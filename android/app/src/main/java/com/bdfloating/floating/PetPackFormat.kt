package com.bdfloating.floating

import org.json.JSONObject
import java.io.File
import java.text.Normalizer
import java.text.SimpleDateFormat
import java.util.Calendar
import java.util.Date
import java.util.Locale
import java.util.TimeZone
import kotlin.math.ceil
import kotlin.math.floor
import kotlin.math.max
import kotlin.math.sqrt

/**
 * Pet pack schema, validation, fallback resolution, manifest builders and
 * offline bonding stats. Mirrors `src/pets/petPackTypes.ts` and
 * `src/pets/bonding.ts`.
 *
 * Layout (same as `devig-v1.2-best.zip`):
 *   pets/<id>/pack/pack.json
 *   pets/<id>/pack/<state>_sheet.png   (12 sheets)
 *   pets/<id>/store.json
 *   pets/<id>/README.md
 */
object PetPackFormat {
  val STATES = listOf(
    "idle",
    "thinking",
    "working",
    "attention",
    "notification",
    "dance",
    "wave",
    "special",
    "tapLeft",
    "tapRight",
    "sleep",
    "error",
  )

  val SHEET_FILES: Map<String, String> = mapOf(
    "idle" to "idle_sheet.png",
    "thinking" to "thinking_sheet.png",
    "working" to "working_sheet.png",
    "attention" to "attention_sheet.png",
    "notification" to "notification_sheet.png",
    "dance" to "dance_sheet.png",
    "wave" to "wave_sheet.png",
    "special" to "special_sheet.png",
    "tapLeft" to "tapLeft_sheet.png",
    "tapRight" to "tapRight_sheet.png",
    "sleep" to "sleep_sheet.png",
    "error" to "error_sheet.png",
  )

  const val PACK_SCHEMA = "bd-pet-pack/v1"
  const val STORE_SCHEMA = "bd-pet-store/v1"
  const val DEFAULT_FPS = 10
  const val MIN_FPS = 1
  const val MAX_FPS = 30
  const val MAX_FRAME_PX = 256
  const val MAX_SHEET_DIMENSION = 8192
  const val MAX_SHEET_BYTES = 32L * 1024L * 1024L
  const val MAX_PACK_BYTES = 128L * 1024L * 1024L
  const val MAX_ZIP_ENTRIES = 512
  const val MAX_FRAMES_PER_SHEET = 64
  const val DEFAULT_PACK_ID = "bd-default"

  const val MODE_PACK = "pack"
  const val MODE_IMAGE = "image"
  const val MODE_RING = "ring"
  val MODES = setOf(MODE_PACK, MODE_IMAGE, MODE_RING)

  private val SLUG_PATTERN = Regex("^[a-z0-9][a-z0-9-]{0,47}$")
  private val SHEET_FILE_PATTERN = Regex("^[A-Za-z0-9][A-Za-z0-9_.-]{0,79}\\.png$")
  private val DAY_PATTERN = Regex("^\\d{4}-\\d{2}-\\d{2}$")
  private val DIGITS_PATTERN = Regex("^\\d+$")
  private val LEVEL_TITLES = arrayOf(
    "New friend",
    "Buddy",
    "Companion",
    "Bestie",
    "Soulmate",
    "Legend",
  )

  data class SheetSpec(
    val file: String,
    val frames: Int,
    val columns: Int,
    val rows: Int,
    val frameWidth: Int,
    val frameHeight: Int,
    val fps: Int,
    val fallbackOf: String? = null,
  )

  data class Manifest(
    val id: String,
    val name: String,
    val version: String,
    val fps: Int,
    val states: Map<String, SheetSpec>,
    val source: String = "",
    val createdAt: String = "",
  ) {
    /** State sheet, else the idle sheet when the state or its file is absent. */
    fun resolve(state: String): SheetSpec? {
      val idle = states["idle"] ?: return null
      val direct = if (state in STATES) states[state] else null
      return direct ?: idle
    }
  }

  data class ParseResult(val manifest: Manifest?, val error: String?)

  // -------------------------------------------------------------------------
  // Names and numbers
  // -------------------------------------------------------------------------

  fun slugify(name: String): String {
    val ascii = Normalizer.normalize(name, Normalizer.Form.NFKD)
      .replace(Regex("\\p{M}+"), "")
      .lowercase(Locale.US)
    val cleaned = ascii
      .replace(Regex("[^a-z0-9]+"), "-")
      .trim('-')
      .take(40)
      .trimEnd('-')
    if (cleaned.isEmpty()) {
      return "pet"
    }
    return if (cleaned[0] in 'a'..'z') cleaned else "pet-$cleaned"
  }

  fun isValidSlug(slug: String): Boolean = SLUG_PATTERN.matches(slug)

  fun isSafeSheetFile(file: String): Boolean =
    file.isNotEmpty() &&
      !file.contains('/') &&
      !file.contains('\\') &&
      !file.contains("..") &&
      SHEET_FILE_PATTERN.matches(file)

  fun clampFps(raw: Int): Int = raw.coerceIn(MIN_FPS, MAX_FPS)

  private fun firstText(obj: JSONObject, keys: List<String>): String {
    for (key in keys) {
      if (!obj.has(key) || obj.isNull(key)) {
        continue
      }
      val value = obj.opt(key)
      if (value is String && value.trim().isNotEmpty()) {
        return value.trim()
      }
    }
    return ""
  }

  private fun optPositiveInt(obj: JSONObject, keys: List<String>): Int? {
    for (key in keys) {
      if (!obj.has(key) || obj.isNull(key)) {
        continue
      }
      when (val value = obj.opt(key)) {
        is Number -> {
          val rounded = Math.round(value.toDouble()).toInt()
          if (rounded > 0) {
            return rounded
          }
        }
        is String -> {
          val text = value.trim()
          if (DIGITS_PATTERN.matches(text)) {
            val parsed = text.toIntOrNull() ?: 0
            if (parsed > 0) {
              return parsed
            }
          }
        }
      }
    }
    return null
  }

  // -------------------------------------------------------------------------
  // PNG headers
  // -------------------------------------------------------------------------

  private fun readU32(bytes: ByteArray, offset: Int): Int =
    (bytes[offset].toInt() and 0xFF) * 16777216 +
      (bytes[offset + 1].toInt() and 0xFF) * 65536 +
      (bytes[offset + 2].toInt() and 0xFF) * 256 +
      (bytes[offset + 3].toInt() and 0xFF)

  fun readPngHeader(bytes: ByteArray): IntArray? {
    if (bytes.size < 33) {
      return null
    }
    val signature = intArrayOf(0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A)
    for (index in signature.indices) {
      if ((bytes[index].toInt() and 0xFF) != signature[index]) {
        return null
      }
    }
    val chunk = String(bytes, 12, 4, Charsets.US_ASCII)
    if (chunk != "IHDR") {
      return null
    }
    val width = readU32(bytes, 16)
    val height = readU32(bytes, 20)
    if (width <= 0 || height <= 0) {
      return null
    }
    return intArrayOf(width, height)
  }

  /** [width, height] of a PNG file, or null when it is missing or not a PNG. */
  fun pngSize(file: File): IntArray? {
    if (!file.isFile || file.length() < 33L || file.length() > MAX_SHEET_BYTES) {
      return null
    }
    return try {
      file.inputStream().use { input ->
        val header = ByteArray(33)
        var read = 0
        while (read < 33) {
          val count = input.read(header, read, 33 - read)
          if (count <= 0) {
            break
          }
          read += count
        }
        if (read < 33) null else readPngHeader(header)
      }
    } catch (_: Throwable) {
      null
    }
  }

  // -------------------------------------------------------------------------
  // pack.json parsing and validation
  // -------------------------------------------------------------------------

  fun parseManifest(root: JSONObject, defaultId: String): ParseResult {
    val name = firstText(root, listOf("name", "title", "id"))
      .ifEmpty { defaultId.ifEmpty { "Pet" } }
    val idSource = firstText(root, listOf("id", "slug"))
      .ifEmpty { defaultId.ifEmpty { name } }
    val id = slugify(idSource)
    val version = firstText(root, listOf("version", "packVersion")).ifEmpty { "1.0" }
    val fpsRaw = optPositiveInt(root, listOf("fps", "frameRate", "defaultFps", "frame_fps"))
      ?: DEFAULT_FPS
    val fps = clampFps(fpsRaw)

    val statesSource = root.optJSONObject("states")
      ?: root.optJSONObject("sheets")
      ?: root.optJSONObject("animations")
      ?: root

    val states = LinkedHashMap<String, SheetSpec>()
    for (state in STATES) {
      if (!statesSource.has(state) || statesSource.isNull(state)) {
        continue
      }
      val raw = statesSource.opt(state)
      val entry: JSONObject? = when (raw) {
        is JSONObject -> raw
        is String -> JSONObject().put("file", raw)
        else -> null
      }
      if (entry == null) {
        return ParseResult(null, "State \"$state\" must be a file name or an object.")
      }
      val file = firstText(entry, listOf("file", "sheet", "filename", "src", "path"))
        .ifEmpty { SHEET_FILES[state] ?: "${state}_sheet.png" }
      if (!isSafeSheetFile(file)) {
        return ParseResult(null, "State \"$state\" needs a safe .png sheet file name.")
      }
      var columns = optPositiveInt(entry, listOf("columns", "cols", "gridColumns")) ?: 0
      var rows = optPositiveInt(entry, listOf("rows", "gridRows")) ?: 0
      var frames = optPositiveInt(entry, listOf("frames", "frameCount", "count")) ?: 0
      if (columns > 0 && rows > 0) {
        if (frames <= 0) {
          frames = columns * rows
        }
        if (frames > columns * rows) {
          return ParseResult(
            null,
            "State \"$state\" has more frames ($frames) than columns x rows.",
          )
        }
      } else if (columns > 0) {
        rows = if (frames > 0) ceil(frames.toDouble() / columns).toInt() else 1
      } else if (rows > 0) {
        columns = if (frames > 0) ceil(frames.toDouble() / rows).toInt() else 1
      } else if (frames > 0) {
        columns = frames
        rows = 1
      } else {
        columns = 1
        rows = 1
        frames = 1
      }
      if (frames <= 0) {
        frames = columns * rows
      }
      val frameWidth = optPositiveInt(entry, listOf("frameWidth", "frameW", "cellWidth")) ?: 0
      val frameHeight = optPositiveInt(entry, listOf("frameHeight", "frameH", "cellHeight")) ?: 0
      val stateFps = clampFps(optPositiveInt(entry, listOf("fps")) ?: fps)
      states[state] = SheetSpec(
        file = file,
        frames = frames,
        columns = columns,
        rows = rows,
        frameWidth = frameWidth,
        frameHeight = frameHeight,
        fps = stateFps,
      )
    }
    if (!states.containsKey("idle")) {
      return ParseResult(null, "pack.json needs an idle state (idle_sheet.png).")
    }
    return ParseResult(
      Manifest(
        id = id,
        name = name,
        version = version,
        fps = fps,
        states = states,
        source = firstText(root, listOf("source")),
        createdAt = firstText(root, listOf("createdAt")),
      ),
      null,
    )
  }

  fun readManifest(packDir: File, defaultId: String): Manifest? {
    val file = File(packDir, "pack.json")
    if (!file.isFile || file.length() > 2L * 1024L * 1024L) {
      return null
    }
    return try {
      parseManifest(JSONObject(file.readText(Charsets.UTF_8)), defaultId).manifest
    } catch (_: Throwable) {
      null
    }
  }

  data class Validation(val manifest: Manifest?, val error: String?)

  /**
   * Check every sheet that the manifest names. The idle sheet must exist and
   * be valid. A missing optional sheet is allowed: the renderer uses idle.
   * A present but broken sheet fails the whole pack, so corrupt packs never
   * reach the bubble.
   */
  fun validatePackDir(packDir: File, defaultId: String): Validation {
    val manifest = readManifest(packDir, defaultId)
      ?: return Validation(null, "pack.json is missing or broken.")
    val updated = LinkedHashMap<String, SheetSpec>()
    for ((state, spec) in manifest.states) {
      val file = File(packDir, spec.file)
      if (!file.isFile) {
        if (state == "idle") {
          return Validation(null, "idle_sheet.png is missing.")
        }
        updated[state] = spec
        continue
      }
      if (file.length() > MAX_SHEET_BYTES) {
        return Validation(null, "${spec.file} is larger than 32 MB.")
      }
      val size = pngSize(file)
        ?: return Validation(null, "${spec.file} is not a valid PNG.")
      val width = size[0]
      val height = size[1]
      if (width > MAX_SHEET_DIMENSION || height > MAX_SHEET_DIMENSION) {
        return Validation(null, "${spec.file} is larger than ${MAX_SHEET_DIMENSION}px.")
      }
      if (spec.columns < 1 || spec.rows < 1) {
        return Validation(null, "${spec.file} needs a valid frame grid.")
      }
      if (width % spec.columns != 0 || height % spec.rows != 0) {
        return Validation(null, "${spec.file} does not divide into whole frames.")
      }
      val frameWidth = width / spec.columns
      val frameHeight = height / spec.rows
      if (spec.frameWidth > 0 && spec.frameWidth != frameWidth) {
        return Validation(null, "${spec.file} frameWidth does not match its PNG.")
      }
      if (spec.frameHeight > 0 && spec.frameHeight != frameHeight) {
        return Validation(null, "${spec.file} frameHeight does not match its PNG.")
      }
      updated[state] = spec.copy(frameWidth = frameWidth, frameHeight = frameHeight)
    }
    return Validation(manifest.copy(states = updated), null)
  }

  fun manifestToJson(manifest: Manifest): JSONObject {
    val idle = manifest.states["idle"]
    val root = JSONObject()
    root.put("schema", PACK_SCHEMA)
    root.put("id", manifest.id)
    root.put("name", manifest.name)
    root.put("version", manifest.version)
    root.put("fps", manifest.fps)
    root.put("frameWidth", idle?.frameWidth ?: 0)
    root.put("frameHeight", idle?.frameHeight ?: 0)
    root.put("columns", idle?.columns ?: 1)
    root.put("rows", idle?.rows ?: 1)
    root.put("fallback", "idle")
    if (manifest.source.isNotEmpty()) {
      root.put("source", manifest.source)
    }
    if (manifest.createdAt.isNotEmpty()) {
      root.put("createdAt", manifest.createdAt)
    }
    val states = JSONObject()
    for (state in STATES) {
      val spec = manifest.states[state] ?: continue
      val entry = JSONObject()
      entry.put("file", spec.file)
      entry.put("frames", spec.frames)
      entry.put("columns", spec.columns)
      entry.put("rows", spec.rows)
      entry.put("frameWidth", spec.frameWidth)
      entry.put("frameHeight", spec.frameHeight)
      entry.put("fps", spec.fps)
      if (!spec.fallbackOf.isNullOrEmpty()) {
        entry.put("fallbackOf", spec.fallbackOf)
      }
      states.put(state, entry)
    }
    root.put("states", states)
    return root
  }

  fun buildReadme(manifest: Manifest): String {
    val lines = ArrayList<String>()
    lines.add("# ${manifest.name} — Pet Pack")
    lines.add("")
    lines.add("- Pack id: `${manifest.id}`")
    lines.add("- Version: ${manifest.version}")
    lines.add("- Frames per second: ${manifest.fps}")
    lines.add("- Schema: $PACK_SCHEMA")
    lines.add("")
    lines.add("## States")
    lines.add("")
    lines.add("| State | Sheet | Frames | Grid |")
    lines.add("| --- | --- | --- | --- |")
    for (state in STATES) {
      val spec = manifest.states[state]
      if (spec == null) {
        lines.add("| $state | fallback to idle_sheet.png | 1 | 1x1 |")
        continue
      }
      val fallback = if (spec.fallbackOf.isNullOrEmpty()) "" else " (fallback: ${spec.fallbackOf})"
      lines.add(
        "| $state | ${spec.file}$fallback | ${spec.frames} | ${spec.columns}x${spec.rows} |",
      )
    }
    lines.add("")
    lines.add("## Folders")
    lines.add("")
    lines.add("- `pack/pack.json` — state list, frame grid and FPS.")
    lines.add("- `pack/*_sheet.png` — 12 sprite sheets.")
    lines.add("- `store.json` — offline bonding stats (taps, answers, daily streak).")
    lines.add("")
    lines.add("The bubble draws one active sheet at a time, downsampled to the bubble size.")
    lines.add("Every missing or unpicked state falls back to `idle_sheet.png`.")
    lines.add("")
    return lines.joinToString("\n")
  }

  // -------------------------------------------------------------------------
  // store.json and offline bonding stats
  // -------------------------------------------------------------------------

  data class Bonding(
    val taps: Int = 0,
    val answers: Int = 0,
    val streak: Int = 0,
    val lastActiveDay: String = "",
  )

  fun readJson(file: File): JSONObject? {
    if (!file.isFile || file.length() <= 0L || file.length() > 2L * 1024L * 1024L) {
      return null
    }
    return try {
      JSONObject(file.readText(Charsets.UTF_8))
    } catch (_: Throwable) {
      null
    }
  }

  fun readBonding(store: JSONObject?): Bonding {
    val raw = store?.optJSONObject("bonding") ?: return Bonding()
    val taps = optPositiveInt(raw, listOf("taps")) ?: 0
    val answers = optPositiveInt(raw, listOf("answers")) ?: 0
    val streak = optPositiveInt(raw, listOf("streak")) ?: 0
    val day = firstText(raw, listOf("lastActiveDay"))
    return Bonding(
      taps = taps,
      answers = answers,
      streak = streak,
      lastActiveDay = if (DAY_PATTERN.matches(day)) day else "",
    )
  }

  fun todayKey(nowMs: Long = System.currentTimeMillis()): String {
    val format = SimpleDateFormat("yyyy-MM-dd", Locale.US)
    format.timeZone = TimeZone.getTimeZone("UTC")
    return format.format(Date(nowMs))
  }

  fun previousDay(dayKey: String): String {
    val parts = dayKey.split("-")
    if (parts.size != 3) {
      return ""
    }
    val year = parts[0].toIntOrNull() ?: return ""
    val month = parts[1].toIntOrNull() ?: return ""
    val day = parts[2].toIntOrNull() ?: return ""
    val calendar = Calendar.getInstance(TimeZone.getTimeZone("UTC"))
    calendar.clear()
    calendar.set(year, month - 1, day)
    calendar.add(Calendar.DAY_OF_MONTH, -1)
    val format = SimpleDateFormat("yyyy-MM-dd", Locale.US)
    format.timeZone = TimeZone.getTimeZone("UTC")
    return format.format(calendar.time)
  }

  fun recordBonding(current: Bonding, event: String, today: String = todayKey()): Bonding {
    var streak = current.streak
    var lastDay = current.lastActiveDay
    if (DAY_PATTERN.matches(today)) {
      streak = when {
        current.lastActiveDay == today -> max(1, current.streak)
        current.lastActiveDay.isNotEmpty() && current.lastActiveDay == previousDay(today) ->
          current.streak + 1
        else -> 1
      }
      lastDay = today
    }
    return Bonding(
      taps = current.taps + if (event == "tap") 1 else 0,
      answers = current.answers + if (event == "answer") 1 else 0,
      streak = streak,
      lastActiveDay = lastDay,
    )
  }

  fun bondingXp(stats: Bonding): Int = stats.taps + stats.answers * 3

  fun bondingLevel(stats: Bonding): Int = floor(sqrt(bondingXp(stats) / 10.0)).toInt() + 1

  fun bondingBadge(stats: Bonding): String {
    val level = bondingLevel(stats)
    val title = LEVEL_TITLES[(level - 1).coerceIn(0, LEVEL_TITLES.size - 1)]
    return "Lv $level $title · ${stats.taps} taps · ${stats.answers} answers · ${stats.streak}-day streak"
  }

  fun buildStoreJson(
    id: String,
    name: String,
    version: String,
    bonding: Bonding,
    updatedAt: String = todayKey(),
  ): JSONObject {
    val root = JSONObject()
    root.put("schema", STORE_SCHEMA)
    root.put("id", slugify(id))
    root.put("name", name.ifEmpty { "Pet" })
    root.put("version", version)
    root.put("updatedAt", updatedAt)
    val stats = JSONObject()
    stats.put("taps", bonding.taps)
    stats.put("answers", bonding.answers)
    stats.put("streak", bonding.streak)
    stats.put("lastActiveDay", bonding.lastActiveDay)
    root.put("bonding", stats)
    return root
  }

  fun applyBondingToStore(store: JSONObject, bonding: Bonding) {
    val stats = JSONObject()
    stats.put("taps", bonding.taps)
    stats.put("answers", bonding.answers)
    stats.put("streak", bonding.streak)
    stats.put("lastActiveDay", bonding.lastActiveDay)
    store.put("bonding", stats)
    store.put("schema", STORE_SCHEMA)
    store.put("updatedAt", todayKey())
  }
}
