package com.bdfloating.floating

import android.content.Context
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Paint
import android.graphics.RectF
import org.json.JSONArray
import org.json.JSONObject
import java.io.BufferedInputStream
import java.io.BufferedOutputStream
import java.io.File
import java.io.FileOutputStream
import java.io.InputStream
import java.util.UUID
import java.util.zip.ZipEntry
import java.util.zip.ZipInputStream
import java.util.zip.ZipOutputStream
import kotlin.math.ceil
import kotlin.math.min
import kotlin.math.sin

/**
 * Pet pack storage, `.zip` import/export, PNG-only studio builder and the
 * bundled default mini-pack.
 *
 * Imports unpack into a hidden staging folder next to the library, validate
 * pack.json and every PNG header, then move the folder into
 * `filesDir/pets/<id>/` with one atomic rename. Corrupt or half-written packs
 * never reach the bubble.
 *
 * Kotlin mirrors `src/pets/petPackManager.ts` and `src/pets/petPackTypes.ts`.
 */
object PetPackManager {
  private const val PREFS = "bd_pet_prefs"
  private const val KEY_MODE = "bubble_mode"
  private const val KEY_ACTIVE = "active_pack"
  private const val STUDIO_DIR = "pet_studio"
  private const val EXPORT_DIR = "pet_exports"
  private const val MAX_PICKED_PNG_BYTES = 32L * 1024L * 1024L

  data class ZipOutcome(val ok: Boolean, val error: String?, val file: File?)

  private fun prefs(context: Context) =
    context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)

  fun libraryDir(context: Context): File =
    File(context.filesDir, "pets").apply { if (!isDirectory) mkdirs() }

  fun packDir(context: Context, rawId: String): File {
    val id = if (PetPackFormat.isValidSlug(rawId)) rawId else PetPackFormat.DEFAULT_PACK_ID
    return File(libraryDir(context), id)
  }

  fun packFolder(context: Context, rawId: String): File = File(packDir(context, rawId), "pack")

  fun studioDir(context: Context): File =
    File(context.cacheDir, STUDIO_DIR).apply { if (!isDirectory) mkdirs() }

  // -------------------------------------------------------------------------
  // Bubble mode and active pack
  // -------------------------------------------------------------------------

  fun bubbleMode(context: Context): String {
    val saved = prefs(context).getString(KEY_MODE, null)
    if (saved != null && saved in PetPackFormat.MODES) {
      return saved
    }
    // Older builds showed a picked PNG/GIF whenever one existed.
    return if (FloatingAssistantAvatar.hasCustomBubble(context)) {
      PetPackFormat.MODE_IMAGE
    } else {
      PetPackFormat.MODE_RING
    }
  }

  fun activePackId(context: Context): String {
    val id = prefs(context).getString(KEY_ACTIVE, "") ?: ""
    if (id.isEmpty() || !PetPackFormat.isValidSlug(id)) {
      return ""
    }
    val packJson = File(packDir(context, id), "pack/pack.json")
    return if (packJson.isFile) id else ""
  }

  fun activePackDir(context: Context): File? {
    val id = activePackId(context)
    return if (id.isEmpty()) null else packDir(context, id)
  }

  private fun saveActive(context: Context, id: String, mode: String) {
    prefs(context)
      .edit()
      .putString(KEY_ACTIVE, id)
      .putString(KEY_MODE, mode)
      .apply()
  }

  fun setMode(context: Context, mode: String): Boolean {
    if (mode !in PetPackFormat.MODES) {
      return false
    }
    if (mode == PetPackFormat.MODE_PACK) {
      ensureDefaultPack(context)
      if (activePackId(context).isEmpty()) {
        prefs(context).edit().putString(KEY_ACTIVE, PetPackFormat.DEFAULT_PACK_ID).apply()
      }
    }
    prefs(context).edit().putString(KEY_MODE, mode).apply()
    return true
  }

  fun activatePack(context: Context, rawId: String): Boolean {
    val id = rawId.trim()
    if (!PetPackFormat.isValidSlug(id)) {
      return false
    }
    val dir = packDir(context, id)
    if (!dir.isDirectory) {
      return false
    }
    val validation = PetPackFormat.validatePackDir(File(dir, "pack"), id)
    if (validation.manifest == null) {
      return false
    }
    saveActive(context, id, PetPackFormat.MODE_PACK)
    return true
  }

  fun deletePack(context: Context, rawId: String): Boolean {
    val id = rawId.trim()
    if (!PetPackFormat.isValidSlug(id) || id == PetPackFormat.DEFAULT_PACK_ID) {
      return false
    }
    val dir = packDir(context, id)
    if (!dir.isDirectory) {
      return false
    }
    val wasActive = activePackId(context) == id
    val deleted = runCatching { dir.deleteRecursively() }.getOrDefault(false)
    if (deleted && wasActive) {
      ensureDefaultPack(context)
      saveActive(context, PetPackFormat.DEFAULT_PACK_ID, PetPackFormat.MODE_PACK)
    }
    return deleted
  }

  fun activeJson(context: Context): String {
    val id = activePackId(context)
    val manifest = if (id.isEmpty()) {
      null
    } else {
      PetPackFormat.readManifest(File(packDir(context, id), "pack"), id)
    }
    return JSONObject().apply {
      put("mode", bubbleMode(context))
      put("packId", if (manifest != null) id else "")
      put("packName", manifest?.name ?: "")
    }.toString()
  }

  // -------------------------------------------------------------------------
  // Library
  // -------------------------------------------------------------------------

  private fun entryJson(
    context: Context,
    dir: File,
    manifest: PetPackFormat.Manifest,
    activeId: String,
  ): JSONObject {
    val store = PetPackFormat.readJson(File(dir, "store.json"))
    val bonding = PetPackFormat.readBonding(store)
    val packFolder = File(dir, "pack")
    val sheets = packFolder.listFiles()
      ?.count { it.isFile && it.name.endsWith("_sheet.png") }
      ?: 0
    val size = runCatching {
      dir.walkTopDown().filter { it.isFile }.sumOf { it.length() }
    }.getOrDefault(0L)
    return JSONObject().apply {
      put("id", manifest.id)
      put("name", manifest.name)
      put("version", manifest.version)
      put("fps", manifest.fps)
      put("sizeBytes", size)
      put("active", manifest.id == activeId)
      put("sheetCount", sheets)
      put("badge", PetPackFormat.bondingBadge(bonding))
      put(
        "bonding",
        JSONObject().apply {
          put("taps", bonding.taps)
          put("answers", bonding.answers)
          put("streak", bonding.streak)
          put("lastActiveDay", bonding.lastActiveDay)
        },
      )
    }
  }

  fun listPacksJson(context: Context): String {
    ensureDefaultPack(context)
    val activeId = activePackId(context)
    val array = JSONArray()
    val dirs = libraryDir(context).listFiles()
      ?.filter { it.isDirectory && !it.name.startsWith(".") && PetPackFormat.isValidSlug(it.name) }
      ?.sortedBy { it.name }
      ?: emptyList()
    for (dir in dirs) {
      val manifest = PetPackFormat.readManifest(File(dir, "pack"), dir.name) ?: continue
      array.put(entryJson(context, dir, manifest, activeId))
    }
    return array.toString()
  }

  fun readStoreJson(context: Context, rawId: String): String {
    val id = rawId.trim()
    if (!PetPackFormat.isValidSlug(id)) {
      return ""
    }
    val store = PetPackFormat.readJson(File(packDir(context, id), "store.json")) ?: return ""
    return store.toString()
  }

  /** Add one local tap or answer to the active pack's store.json. */
  fun recordBond(context: Context, event: String) {
    try {
      val id = activePackId(context)
      if (id.isEmpty()) {
        return
      }
      val storeFile = File(packDir(context, id), "store.json")
      val store = PetPackFormat.readJson(storeFile)
        ?: PetPackFormat.buildStoreJson(id, id, "1.0", PetPackFormat.Bonding())
      val next = PetPackFormat.recordBonding(PetPackFormat.readBonding(store), event)
      PetPackFormat.applyBondingToStore(store, next)
      writeAtomic(storeFile, store.toString(2))
    } catch (_: Throwable) {
      // Bonding is best effort and never breaks the bubble.
    }
  }

  // -------------------------------------------------------------------------
  // Atomic folder install
  // -------------------------------------------------------------------------

  /**
   * Move `staged` to `target` with one rename. The old folder is kept until
   * the new one is in place, so a failed build or import leaves the working
   * pack untouched.
   */
  private fun atomicInstall(target: File, staged: File): Boolean {
    val parent = target.parentFile ?: return false
    if (!parent.exists() && !parent.mkdirs()) {
      return false
    }
    val backup = File(parent, ".old-${target.name}-${System.nanoTime()}")
    val hadOld = target.exists()
    if (hadOld && !target.renameTo(backup)) {
      return false
    }
    if (!staged.renameTo(target)) {
      if (hadOld && backup.exists()) {
        backup.renameTo(target)
      }
      return false
    }
    if (hadOld && backup.exists()) {
      backup.deleteRecursively()
    }
    return true
  }

  private fun newStaging(context: Context): File {
    val dir = File(libraryDir(context), ".staging-${UUID.randomUUID()}")
    dir.mkdirs()
    return dir
  }

  private fun writeText(file: File, text: String): Boolean = try {
    file.parentFile?.let { if (!it.exists()) it.mkdirs() }
    file.writeText(text, Charsets.UTF_8)
    true
  } catch (_: Throwable) {
    false
  }

  private fun writeAtomic(file: File, text: String): Boolean = try {
    file.parentFile?.let { if (!it.exists()) it.mkdirs() }
    val temp = File(file.parentFile, "${file.name}.tmp-${System.nanoTime()}")
    temp.writeText(text, Charsets.UTF_8)
    if (!temp.renameTo(file)) {
      file.writeText(text, Charsets.UTF_8)
      temp.delete()
    }
    true
  } catch (_: Throwable) {
    false
  }

  private fun copyFile(source: File, target: File): Boolean = try {
    target.parentFile?.let { if (!it.exists()) it.mkdirs() }
    source.inputStream().use { input ->
      FileOutputStream(target).use { output -> input.copyTo(output) }
    }
    true
  } catch (_: Throwable) {
    false
  }

  // -------------------------------------------------------------------------
  // Bundled lightweight default mini-pack
  // -------------------------------------------------------------------------

  /**
   * Create the small built-in pack (4 frames per state, 64 px cells) when it
   * is missing. It ships no binary files in the repo and works on first run.
   */
  @Synchronized
  fun ensureDefaultPack(context: Context) {
    val target = packDir(context, PetPackFormat.DEFAULT_PACK_ID)
    val existing = PetPackFormat.validatePackDir(File(target, "pack"), PetPackFormat.DEFAULT_PACK_ID)
    if (existing.manifest != null) {
      return
    }
    val staging = newStaging(context)
    try {
      val manifest = generateDefaultPack(staging) ?: return
      val validation = PetPackFormat.validatePackDir(File(staging, "pack"), manifest.id)
      if (validation.manifest == null) {
        return
      }
      atomicInstall(target, staging)
    } catch (_: Throwable) {
      // The ring bubble still works without the mini-pack.
    } finally {
      staging.deleteRecursively()
    }
  }

  private fun generateDefaultPack(staging: File): PetPackFormat.Manifest? {
    val packFolder = File(staging, "pack").apply { mkdirs() }
    val specs = LinkedHashMap<String, PetPackFormat.SheetSpec>()
    val frames = 4
    val cell = 64
    for (state in PetPackFormat.STATES) {
      val sheet = Bitmap.createBitmap(cell * frames, cell, Bitmap.Config.ARGB_8888)
      val canvas = Canvas(sheet)
      val paint = Paint(Paint.ANTI_ALIAS_FLAG).apply { style = Paint.Style.FILL }
      val color = defaultStateColor(state)
      for (index in 0 until frames) {
        drawMiniFrame(canvas, paint, index * cell + cell / 2f, cell / 2f, state, color, index, frames)
      }
      val file = File(packFolder, PetPackFormat.SHEET_FILES[state] ?: "${state}_sheet.png")
      val saved = try {
        FileOutputStream(file).use { sheet.compress(Bitmap.CompressFormat.PNG, 100, it) }
      } finally {
        sheet.recycle()
      }
      if (!saved) {
        return null
      }
      specs[state] = PetPackFormat.SheetSpec(
        file = file.name,
        frames = frames,
        columns = frames,
        rows = 1,
        frameWidth = cell,
        frameHeight = cell,
        fps = PetPackFormat.DEFAULT_FPS,
      )
    }
    val manifest = PetPackFormat.Manifest(
      id = PetPackFormat.DEFAULT_PACK_ID,
      name = "BD Mini",
      version = "1.0",
      fps = PetPackFormat.DEFAULT_FPS,
      states = specs,
      source = "bundled",
      createdAt = PetPackFormat.todayKey(),
    )
    writeText(File(packFolder, "pack.json"), PetPackFormat.manifestToJson(manifest).toString(2))
    writeText(
      File(staging, "store.json"),
      PetPackFormat.buildStoreJson(
        PetPackFormat.DEFAULT_PACK_ID,
        manifest.name,
        manifest.version,
        PetPackFormat.Bonding(),
      ).toString(2),
    )
    writeText(File(staging, "README.md"), PetPackFormat.buildReadme(manifest))
    return manifest
  }

  private fun defaultStateColor(state: String): Int = Color.parseColor(
    when (state) {
      "thinking" -> "#6FB3FF"
      "working" -> "#57C98A"
      "attention" -> "#F0B95C"
      "notification" -> "#FF8A65"
      "dance" -> "#E879F9"
      "wave" -> "#7D93FF"
      "special" -> "#F0B95C"
      "tapLeft", "tapRight" -> "#93C5FD"
      "sleep" -> "#8E8E96"
      "error" -> "#FF6B61"
      else -> "#7D93FF"
    },
  )

  private fun drawMiniFrame(
    canvas: Canvas,
    paint: Paint,
    cx: Float,
    cy: Float,
    state: String,
    color: Int,
    index: Int,
    frames: Int,
  ) {
    val phase = index.toFloat() / frames.toFloat()
    val bob = sin(phase * Math.PI * 2).toFloat() * 2.5f
    val dark = Color.parseColor("#101014")
    paint.style = Paint.Style.FILL
    paint.strokeWidth = 2.2f
    paint.color = color
    canvas.drawCircle(cx, cy + bob, 24f, paint)

    val eyeY = cy + bob - 5f
    if (state == "sleep") {
      paint.style = Paint.Style.STROKE
      paint.color = dark
      canvas.drawLine(cx - 11f, eyeY, cx - 5f, eyeY, paint)
      canvas.drawLine(cx + 5f, eyeY, cx + 11f, eyeY, paint)
      paint.style = Paint.Style.FILL
    } else {
      paint.color = Color.WHITE
      canvas.drawCircle(cx - 8f, eyeY, 4.5f, paint)
      canvas.drawCircle(cx + 8f, eyeY, 4.5f, paint)
      paint.color = dark
      val look = when (state) {
        "thinking" -> 1.5f
        "tapLeft" -> -1.5f
        "tapRight" -> 1.5f
        else -> 0f
      }
      canvas.drawCircle(cx - 8f + look, eyeY, 2.2f, paint)
      canvas.drawCircle(cx + 8f + look, eyeY, 2.2f, paint)
    }

    val mouthY = cy + bob + 8f
    paint.color = dark
    paint.style = Paint.Style.STROKE
    val mouthBox = RectF(cx - 7f, mouthY - 4f, cx + 7f, mouthY + 5f)
    when (state) {
      "dance" -> canvas.drawArc(mouthBox, 0f, 180f, false, paint)
      "error" -> canvas.drawArc(RectF(cx - 7f, mouthY, cx + 7f, mouthY + 9f), 180f, 180f, false, paint)
      "working" -> canvas.drawLine(cx - 4f, mouthY, cx + 4f, mouthY, paint)
      "thinking", "attention" -> {
        paint.style = Paint.Style.FILL
        canvas.drawCircle(cx, mouthY + 1f, 1.6f, paint)
      }
      else -> canvas.drawArc(mouthBox, 10f, 160f, false, paint)
    }
    paint.style = Paint.Style.FILL

    paint.color = Color.WHITE
    when (state) {
      "wave" -> canvas.drawCircle(cx + 24f, cy - 16f + bob, 4f, paint)
      "dance" -> {
        canvas.drawCircle(cx - 24f, cy - 10f + bob, 3f, paint)
        canvas.drawCircle(cx + 24f, cy - 10f + bob, 3f, paint)
      }
      "notification", "error", "special" -> canvas.drawCircle(cx + 22f, cy - 20f, 4.5f, paint)
      else -> {}
    }
  }

  // -------------------------------------------------------------------------
  // ZIP import
  // -------------------------------------------------------------------------

  private fun errorJson(message: String): String =
    JSONObject().apply {
      put("ok", false)
      put("error", message)
    }.toString()

  private fun successJson(context: Context, id: String, mode: String): String {
    val dir = packDir(context, id)
    val manifest = PetPackFormat.readManifest(File(dir, "pack"), id)
    return JSONObject().apply {
      put("ok", true)
      put("mode", mode)
      if (manifest != null) {
        put("pack", entryJson(context, dir, manifest, activePackId(context)))
      }
    }.toString()
  }

  private fun extractZip(input: InputStream, staging: File): String? {
    val canonicalRoot = staging.canonicalFile
    var entries = 0
    var total = 0L
    try {
      ZipInputStream(BufferedInputStream(input)).use { zip ->
        while (true) {
          val entry = zip.nextEntry ?: break
          entries += 1
          if (entries > PetPackFormat.MAX_ZIP_ENTRIES) {
            return "The .zip has too many files."
          }
          if (entry.isDirectory) {
            zip.closeEntry()
            continue
          }
          val rawName = entry.name.replace('\\', '/')
          if (rawName.startsWith("/") || rawName.contains("..")) {
            return "The .zip has an unsafe file path."
          }
          val target = File(staging, rawName)
          val canonical = target.canonicalFile
          if (!canonical.path.startsWith(canonicalRoot.path + File.separator)) {
            return "The .zip has an unsafe file path."
          }
          val parent = canonical.parentFile
          if (parent != null && !parent.exists() && !parent.mkdirs()) {
            return "Could not unpack the .zip."
          }
          FileOutputStream(canonical).use { output ->
            val buffer = ByteArray(16 * 1024)
            while (true) {
              val read = zip.read(buffer)
              if (read <= 0) {
                break
              }
              total += read
              if (total > PetPackFormat.MAX_PACK_BYTES) {
                return "The pack is larger than 128 MB."
              }
              output.write(buffer, 0, read)
            }
          }
          zip.closeEntry()
        }
      }
    } catch (_: Throwable) {
      return "This file is not a readable .zip archive."
    }
    return null
  }

  private fun findPackRoot(staging: File): File? {
    val candidates = runCatching {
      staging.walkTopDown()
        .filter { it.isFile && it.name == "pack.json" && it.parentFile?.name == "pack" }
        .toList()
    }.getOrDefault(emptyList())
    if (candidates.isEmpty()) {
      return null
    }
    val preferred = candidates.firstOrNull {
      val parentName = it.parentFile?.parentFile?.name
      val grandName = it.parentFile?.parentFile?.parentFile?.name
      parentName == "pets" || grandName == "pets"
    } ?: candidates.first()
    return preferred.parentFile?.parentFile
  }

  /**
   * Validate and install a `.zip` pack from any input stream. Returns a JSON
   * summary. Nothing is moved into `filesDir/pets/` until every check passes.
   */
  fun importZip(context: Context, input: InputStream): String {
    val staging = newStaging(context)
    try {
      val extractError = extractZip(input, staging)
      if (extractError != null) {
        return errorJson(extractError)
      }
      val packRoot = findPackRoot(staging)
        ?: return errorJson("This .zip has no pets/<id>/pack/pack.json folder.")
      val packFolder = File(packRoot, "pack")
      val defaultId = packRoot.name
      val validation = PetPackFormat.validatePackDir(packFolder, defaultId)
      val manifest = validation.manifest
      if (manifest == null) {
        return errorJson(validation.error ?: "This pack is not valid.")
      }
      // Normalize store.json, keeping any extra fields from the imported pack.
      val storeFile = File(packRoot, "store.json")
      val store = PetPackFormat.readJson(storeFile) ?: JSONObject()
      store.put("schema", PetPackFormat.STORE_SCHEMA)
      store.put("id", manifest.id)
      store.put("name", manifest.name)
      if (!store.has("version")) {
        store.put("version", manifest.version)
      }
      val bonding = PetPackFormat.readBonding(store)
      PetPackFormat.applyBondingToStore(store, bonding)
      if (!writeAtomic(storeFile, store.toString(2))) {
        return errorJson("Could not write store.json for this pack.")
      }
      if (!File(packRoot, "README.md").isFile) {
        writeAtomic(File(packRoot, "README.md"), PetPackFormat.buildReadme(manifest))
      }
      // The archive already holds the pack.json; make sure it carries the
      // canonical schema fields for the renderer.
      val normalizedManifest = PetPackFormat.manifestToJson(manifest)
      writeAtomic(File(packFolder, "pack.json"), normalizedManifest.toString(2))

      val target = packDir(context, manifest.id)
      if (!atomicInstall(target, packRoot)) {
        return errorJson("Could not install the pack into app storage.")
      }
      saveActive(context, manifest.id, PetPackFormat.MODE_PACK)
      return successJson(context, manifest.id, PetPackFormat.MODE_PACK)
    } catch (t: Throwable) {
      return errorJson(t.message ?: "Could not import the pack.")
    } finally {
      staging.deleteRecursively()
    }
  }

  // -------------------------------------------------------------------------
  // PNG-only studio builder
  // -------------------------------------------------------------------------

  private fun safeStudioFile(context: Context, path: String): File? {
    if (path.isEmpty()) {
      return null
    }
    return try {
      val file = File(path).canonicalFile
      val allowedRoots = listOf(
        studioDir(context).canonicalFile,
        File(context.cacheDir, STUDIO_DIR).canonicalFile,
        File(context.filesDir, STUDIO_DIR).canonicalFile,
      )
      val allowed = allowedRoots.any { root ->
        file.path.startsWith(root.path + File.separator)
      }
      if (allowed && file.isFile) file else null
    } catch (_: Throwable) {
      null
    }
  }

  private fun decodeFrameBitmap(file: File, targetW: Int, targetH: Int): Bitmap? {
    return try {
      val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
      BitmapFactory.decodeFile(file.absolutePath, bounds)
      val maxSide = maxOf(bounds.outWidth, bounds.outHeight)
      val target = maxOf(targetW, targetH)
      if (maxSide <= 0 || target <= 0) {
        return null
      }
      var sample = 1
      while (maxSide / (sample * 2) >= target) {
        sample *= 2
      }
      BitmapFactory.decodeFile(
        file.absolutePath,
        BitmapFactory.Options().apply {
          inSampleSize = sample
          inPreferredConfig = Bitmap.Config.ARGB_8888
        },
      )
    } catch (_: Throwable) {
      null
    }
  }

  /**
   * Build a pack from PNG sources only. A state can be one pre-made sheet PNG
   * (auto-detected strip or explicit columns/rows) or many frame PNGs, which
   * are stitched into one row-major sheet. Unpicked states get a copy of
   * idle_sheet.png. Everything is written to staging and moved atomically.
   */
  fun buildFromStudio(context: Context, requestJson: String): String {
    val staging = newStaging(context)
    try {
      val request = try {
        JSONObject(requestJson)
      } catch (_: Throwable) {
        return errorJson("Invalid build request.")
      }
      val name = request.optString("name", "").trim()
      if (name.isEmpty()) {
        return errorJson("Enter a pet name first.")
      }
      val slug = PetPackFormat.slugify(
        request.optString("slug", "").ifEmpty { name },
      )
      if (!PetPackFormat.isValidSlug(slug)) {
        return errorJson("Pet name needs at least one letter or digit.")
      }
      val fps = PetPackFormat.clampFps(
        if (request.has("fps")) request.optInt("fps", PetPackFormat.DEFAULT_FPS) else PetPackFormat.DEFAULT_FPS,
      )
      val statesReq = request.optJSONObject("states") ?: JSONObject()
      if (!statesReq.has("idle") || statesReq.isNull("idle")) {
        return errorJson("Add an idle sheet or frames for the idle state.")
      }
      val packFolder = File(staging, "pack").apply { mkdirs() }
      val specs = LinkedHashMap<String, PetPackFormat.SheetSpec>()

      for (state in PetPackFormat.STATES) {
        if (!statesReq.has(state) || statesReq.isNull(state)) {
          continue
        }
        val item = statesReq.optJSONObject(state)
          ?: return errorJson("Invalid PNG source for $state.")
        val mode = item.optString("mode", "sheet")
        val sheetName = PetPackFormat.SHEET_FILES[state] ?: "${state}_sheet.png"
        val sheetFile = File(packFolder, sheetName)

        if (mode == "frames") {
          val paths = item.optJSONArray("paths")
          if (paths == null || paths.length() == 0) {
            return errorJson("Pick at least one frame PNG for $state.")
          }
          if (paths.length() > PetPackFormat.MAX_FRAMES_PER_SHEET) {
            return errorJson("Too many frames for $state (max ${PetPackFormat.MAX_FRAMES_PER_SHEET}).")
          }
          val sources = ArrayList<File>()
          var maxWidth = 1
          var maxHeight = 1
          for (index in 0 until paths.length()) {
            val source = safeStudioFile(context, paths.optString(index, ""))
              ?: return errorJson("A frame PNG for $state is missing or outside app storage.")
            val size = PetPackFormat.pngSize(source)
              ?: return errorJson("A frame PNG for $state is not a valid PNG.")
            if (size[0] > PetPackFormat.MAX_SHEET_DIMENSION || size[1] > PetPackFormat.MAX_SHEET_DIMENSION) {
              return errorJson("A frame PNG for $state is too large.")
            }
            maxWidth = maxOf(maxWidth, size[0])
            maxHeight = maxOf(maxHeight, size[1])
            sources.add(source)
          }
          val count = sources.size
          val cellWidth = min(PetPackFormat.MAX_FRAME_PX, maxWidth).coerceAtLeast(1)
          val cellHeight = min(PetPackFormat.MAX_FRAME_PX, maxHeight).coerceAtLeast(1)
          var columns = item.optInt("columns", 0)
          if (columns <= 0 || columns > count) {
            columns = count
          }
          val rows = ceil(count.toDouble() / columns).toInt().coerceAtLeast(1)
          val sheet = Bitmap.createBitmap(cellWidth * columns, cellHeight * rows, Bitmap.Config.ARGB_8888)
          val canvas = Canvas(sheet)
          val paint = Paint(Paint.FILTER_BITMAP_FLAG or Paint.ANTI_ALIAS_FLAG)
          try {
            for (index in 0 until count) {
              val decoded = decodeFrameBitmap(sources[index], cellWidth, cellHeight)
                ?: return errorJson("Could not decode a frame PNG for $state.")
              val column = index % columns
              val row = index / columns
              val scale = min(
                cellWidth.toFloat() / decoded.width.coerceAtLeast(1),
                cellHeight.toFloat() / decoded.height.coerceAtLeast(1),
              )
              val drawWidth = decoded.width * scale
              val drawHeight = decoded.height * scale
              val left = column * cellWidth + (cellWidth - drawWidth) / 2f
              val top = row * cellHeight + (cellHeight - drawHeight) / 2f
              canvas.drawBitmap(
                decoded,
                null,
                RectF(left, top, left + drawWidth, top + drawHeight),
                paint,
              )
              if (!decoded.isRecycled) {
                decoded.recycle()
              }
            }
            val saved = try {
              FileOutputStream(sheetFile).use { sheet.compress(Bitmap.CompressFormat.PNG, 100, it) }
            } finally {
              sheet.recycle()
            }
            if (!saved) {
              return errorJson("Could not write the stitched sheet for $state.")
            }
          } catch (_: Throwable) {
            if (!sheet.isRecycled) {
              sheet.recycle()
            }
            return errorJson("Could not stitch the frames for $state.")
          }
          specs[state] = PetPackFormat.SheetSpec(
            file = sheetName,
            frames = count,
            columns = columns,
            rows = rows,
            frameWidth = cellWidth,
            frameHeight = cellHeight,
            fps = fps,
          )
        } else {
          val source = safeStudioFile(context, item.optString("path", ""))
            ?: return errorJson("Pick a sheet PNG for $state.")
          val size = PetPackFormat.pngSize(source)
            ?: return errorJson("The sheet PNG for $state is not a valid PNG.")
          val width = size[0]
          val height = size[1]
          if (width > PetPackFormat.MAX_SHEET_DIMENSION || height > PetPackFormat.MAX_SHEET_DIMENSION) {
            return errorJson("The sheet PNG for $state is larger than ${PetPackFormat.MAX_SHEET_DIMENSION}px.")
          }
          var columns = item.optInt("columns", 0)
          var rows = item.optInt("rows", 0)
          if (columns <= 0 && rows <= 0) {
            when {
              width == height -> {
                columns = 1
                rows = 1
              }
              width > height && width % height == 0 -> {
                columns = width / height
                rows = 1
              }
              height > width && height % width == 0 -> {
                columns = 1
                rows = height / width
              }
              else -> return errorJson("Could not detect frames for $state. Set columns for this sheet PNG.")
            }
          } else if (columns > 0 && rows <= 0) {
            rows = 1
          } else if (rows > 0 && columns <= 0) {
            columns = 1
          }
          if (columns < 1 || rows < 1 || width % columns != 0 || height % rows != 0) {
            return errorJson("The sheet PNG for $state does not divide into whole frames.")
          }
          val frames = columns * rows
          if (frames > PetPackFormat.MAX_FRAMES_PER_SHEET) {
            return errorJson("Too many frames on the sheet PNG for $state (max ${PetPackFormat.MAX_FRAMES_PER_SHEET}).")
          }
          if (!copyFile(source, sheetFile)) {
            return errorJson("Could not copy the sheet PNG for $state.")
          }
          specs[state] = PetPackFormat.SheetSpec(
            file = sheetName,
            frames = frames,
            columns = columns,
            rows = rows,
            frameWidth = width / columns,
            frameHeight = height / rows,
            fps = fps,
          )
        }
      }

      val idleSpec = specs["idle"]
        ?: return errorJson("Add an idle sheet or frames for the idle state.")
      val idleFile = File(packFolder, idleSpec.file)
      // Every archive has 12 sheets, like devig-v1.2-best.zip.
      val fullSpecs = LinkedHashMap<String, PetPackFormat.SheetSpec>()
      for (state in PetPackFormat.STATES) {
        val existing = specs[state]
        if (existing != null) {
          fullSpecs[state] = existing
          continue
        }
        val copyName = PetPackFormat.SHEET_FILES[state] ?: "${state}_sheet.png"
        val copyTarget = File(packFolder, copyName)
        if (!copyFile(idleFile, copyTarget)) {
          return errorJson("Could not copy idle_sheet.png for $state.")
        }
        fullSpecs[state] = idleSpec.copy(file = copyName, fallbackOf = "idle")
      }

      val draftManifest = PetPackFormat.Manifest(
        id = slug,
        name = name,
        version = "1.0",
        fps = fps,
        states = fullSpecs,
        source = "studio",
        createdAt = PetPackFormat.todayKey(),
      )
      if (!writeAtomic(File(packFolder, "pack.json"), PetPackFormat.manifestToJson(draftManifest).toString(2))) {
        return errorJson("Could not write pack.json.")
      }
      val validation = PetPackFormat.validatePackDir(packFolder, slug)
      val manifest = validation.manifest
      if (manifest == null) {
        return errorJson(validation.error ?: "The built pack is not valid.")
      }
      if (!writeAtomic(File(packFolder, "pack.json"), PetPackFormat.manifestToJson(manifest).toString(2))) {
        return errorJson("Could not write pack.json.")
      }

      // Keep offline bonding stats when the same pet is rebuilt.
      val previousStore = PetPackFormat.readJson(File(packDir(context, slug), "store.json"))
      val bonding = PetPackFormat.readBonding(previousStore)
      val store = PetPackFormat.buildStoreJson(slug, name, manifest.version, bonding)
      if (!writeAtomic(File(staging, "store.json"), store.toString(2))) {
        return errorJson("Could not write store.json.")
      }
      if (!writeAtomic(File(staging, "README.md"), PetPackFormat.buildReadme(manifest))) {
        return errorJson("Could not write README.md.")
      }

      val target = packDir(context, slug)
      if (!atomicInstall(target, staging)) {
        return errorJson("Could not save the pack in app storage.")
      }
      saveActive(context, slug, PetPackFormat.MODE_PACK)
      return JSONObject().apply {
        put("ok", true)
        put("mode", PetPackFormat.MODE_PACK)
        put("pack", entryJson(context, target, manifest, slug))
        put("manifest", PetPackFormat.manifestToJson(manifest))
      }.toString()
    } catch (t: Throwable) {
      return errorJson(t.message ?: "Could not build the pet pack.")
    } finally {
      staging.deleteRecursively()
    }
  }

  /** Describe a copied picker PNG for the studio UI. Null for non-PNG files. */
  fun describeStudioPng(file: File, displayName: String): JSONObject? {
    val size = PetPackFormat.pngSize(file) ?: return null
    if (size[0] > PetPackFormat.MAX_SHEET_DIMENSION || size[1] > PetPackFormat.MAX_SHEET_DIMENSION) {
      return null
    }
    return JSONObject().apply {
      put("id", UUID.randomUUID().toString())
      put("name", displayName.ifEmpty { file.name })
      put("path", file.absolutePath)
      put("width", size[0])
      put("height", size[1])
      put("bytes", file.length())
    }
  }

  /** Copy one picked PNG stream into the studio cache. Null if not a PNG. */
  fun savePickedPng(context: Context, input: InputStream, displayName: String): JSONObject? {
    val target = File(studioDir(context), "${UUID.randomUUID()}.png")
    return try {
      var total = 0L
      input.use { source ->
        FileOutputStream(target).use { output ->
          val buffer = ByteArray(16 * 1024)
          while (true) {
            val read = source.read(buffer)
            if (read <= 0) {
              break
            }
            total += read
            if (total > MAX_PICKED_PNG_BYTES) {
              target.delete()
              return null
            }
            output.write(buffer, 0, read)
          }
        }
      }
      val described = describeStudioPng(target, displayName)
      if (described == null) {
        target.delete()
      }
      described
    } catch (_: Throwable) {
      target.delete()
      null
    }
  }

  // -------------------------------------------------------------------------
  // ZIP export
  // -------------------------------------------------------------------------

  /**
   * Pack `pets/<id>/` into `<id>-pack.zip` in the app cache. The entry names
   * match `devig-v1.2-best.zip`:
   *   pets/<id>/pack/pack.json
   *   pets/<id>/pack/<state>_sheet.png (12)
   *   pets/<id>/store.json
   *   pets/<id>/README.md
   */
  fun exportZip(context: Context, rawId: String): ZipOutcome {
    val id = rawId.trim()
    if (!PetPackFormat.isValidSlug(id)) {
      return ZipOutcome(false, "Pick a pack to export first.", null)
    }
    val dir = packDir(context, id)
    val manifest = PetPackFormat.readManifest(File(dir, "pack"), id)
      ?: return ZipOutcome(false, "This pack is not in the pet library.", null)
    val exportDir = File(context.cacheDir, EXPORT_DIR).apply { mkdirs() }
    val zipFile = File(exportDir, "$id-pack.zip")
    val idleFile = File(dir, "pack/idle_sheet.png")
    val entries = ArrayList<Pair<String, File>>()
    entries.add("pets/$id/pack/pack.json" to File(dir, "pack/pack.json"))
    for (state in PetPackFormat.STATES) {
      val canonical = PetPackFormat.SHEET_FILES[state] ?: "${state}_sheet.png"
      val declared = manifest.states[state]?.file ?: canonical
      val candidate = File(dir, "pack/$declared")
      val source = if (candidate.isFile) candidate else idleFile
      entries.add("pets/$id/pack/$canonical" to source)
    }
    val storeFile = File(dir, "store.json")
    if (!storeFile.isFile) {
      writeAtomic(
        storeFile,
        PetPackFormat.buildStoreJson(id, manifest.name, manifest.version, PetPackFormat.Bonding()).toString(2),
      )
    }
    entries.add("pets/$id/store.json" to storeFile)
    val readmeFile = File(dir, "README.md")
    if (!readmeFile.isFile) {
      writeAtomic(readmeFile, PetPackFormat.buildReadme(manifest))
    }
    entries.add("pets/$id/README.md" to readmeFile)
    return try {
      if (zipFile.exists()) {
        zipFile.delete()
      }
      ZipOutputStream(BufferedOutputStream(FileOutputStream(zipFile))).use { zip ->
        for ((entryName, source) in entries) {
          if (!source.isFile) {
            continue
          }
          zip.putNextEntry(ZipEntry(entryName))
          source.inputStream().use { input -> input.copyTo(zip) }
          zip.closeEntry()
        }
      }
      ZipOutcome(true, null, zipFile)
    } catch (t: Throwable) {
      ZipOutcome(false, t.message ?: "Could not write the .zip file.", null)
    }
  }
}
