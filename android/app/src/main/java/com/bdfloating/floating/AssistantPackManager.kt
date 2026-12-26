package com.bdfloating.floating

import android.content.Context
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.Canvas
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

/**
 * Assistant pack storage: the bundled Rem pack, `.zip` import/export and the
 * PNG-only Studio builder.
 *
 * Imports unpack into a hidden staging folder next to the library, validate
 * `pack.json` and every PNG header, then move the folder into
 * `filesDir/assistants/<id>/` with one atomic rename. Corrupt or half-written
 * packs never reach the overlay.
 *
 * Kotlin mirrors `src/assistants/types.ts` and `src/assistants/studio.ts`.
 */
object AssistantPackManager {
  private const val PREFS = "bd_assistant_prefs"
  private const val KEY_ACTIVE = "active_pack"
  private const val STUDIO_DIR = "assistant_studio"
  private const val EXPORT_DIR = "assistant_exports"
  private const val CACHE_PICK_DIR = "assistant_picks"
  private const val MAX_PICKED_PNG_BYTES = 32L * 1024L * 1024L
  private const val MAX_ZIP_BYTES = 128L * 1024L * 1024L
  private const val MAX_PICKED_ZIP_BYTES = 160L * 1024L * 1024L

  /**
   * Optional built-in pack. It is installed on the first launch but never
   * becomes the active pack, so My Assistants lists Rem + BD Mini.
   */
  const val OPTIONAL_PACK_ID = "bd-mini"

  data class ZipOutcome(val ok: Boolean, val error: String?, val file: File?)

  private fun prefs(context: Context) =
    context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)

  fun libraryDir(context: Context): File =
    File(context.filesDir, AssistantPackFormat.LIBRARY_DIR).apply {
      if (!isDirectory) mkdirs()
    }

  fun packDir(context: Context, rawId: String): File {
    val id = if (AssistantPackFormat.isValidSlug(rawId)) {
      rawId
    } else {
      AssistantPackFormat.DEFAULT_PACK_ID
    }
    return File(libraryDir(context), id)
  }

  fun packFolder(context: Context, rawId: String): File =
    File(packDir(context, rawId), "pack")

  fun studioDir(context: Context): File =
    File(context.cacheDir, STUDIO_DIR).apply { if (!isDirectory) mkdirs() }

  fun pickCacheDir(context: Context): File =
    File(context.cacheDir, CACHE_PICK_DIR).apply { if (!isDirectory) mkdirs() }

  // -------------------------------------------------------------------------
  // Active pack
  // -------------------------------------------------------------------------

  fun activePackId(context: Context): String {
    val id = prefs(context).getString(KEY_ACTIVE, "") ?: ""
    if (id.isEmpty() || !AssistantPackFormat.isValidSlug(id)) {
      return ""
    }
    val packJson = File(packDir(context, id), "pack/pack.json")
    return if (packJson.isFile) id else ""
  }

  fun activePackDir(context: Context): File? {
    val id = activePackId(context)
    return if (id.isEmpty()) null else packDir(context, id)
  }

  fun activeName(context: Context): String {
    val id = activePackId(context)
    if (id.isEmpty()) {
      return ""
    }
    return AssistantPackFormat.readManifest(File(packDir(context, id), "pack"), id)?.name ?: ""
  }

  private fun saveActive(context: Context, id: String) {
    prefs(context).edit().putString(KEY_ACTIVE, id).apply()
  }

  fun activatePack(context: Context, rawId: String): Boolean {
    val id = rawId.trim()
    if (!AssistantPackFormat.isValidSlug(id)) {
      return false
    }
    val dir = packDir(context, id)
    if (!dir.isDirectory) {
      return false
    }
    val validation = AssistantPackFormat.validatePackDir(File(dir, "pack"), id)
    if (validation.manifest == null) {
      return false
    }
    saveActive(context, id)
    return true
  }

  fun deletePack(context: Context, rawId: String): Boolean {
    val id = rawId.trim()
    if (!AssistantPackFormat.isValidSlug(id) ||
      id == AssistantPackFormat.DEFAULT_PACK_ID ||
      id == OPTIONAL_PACK_ID
    ) {
      return false
    }
    val dir = packDir(context, id)
    if (!dir.isDirectory) {
      return false
    }
    val wasActive = activePackId(context) == id
    val deleted = runCatching { dir.deleteRecursively() }.getOrDefault(false)
    if (deleted && wasActive) {
      ensureBundledRem(context)
      saveActive(context, AssistantPackFormat.DEFAULT_PACK_ID)
    }
    return deleted
  }

  fun activeJson(context: Context): String {
    val id = activePackId(context)
    return JSONObject().apply {
      put("packId", id)
      put("packName", activeName(context))
    }.toString()
  }

  // -------------------------------------------------------------------------
  // Library
  // -------------------------------------------------------------------------

  private fun entryJson(
    dir: File,
    manifest: AssistantPackFormat.Manifest,
    activeId: String,
  ): JSONObject {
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
    }
  }

  fun listPacksJson(context: Context): String {
    ensureBundledRem(context)
    val activeId = activePackId(context)
    val array = JSONArray()
    val dirs = libraryDir(context).listFiles()
      ?.filter { it.isDirectory && !it.name.startsWith(".") && AssistantPackFormat.isValidSlug(it.name) }
      ?.sortedBy { it.name }
      ?: emptyList()
    for (dir in dirs) {
      val manifest = AssistantPackFormat.readManifest(File(dir, "pack"), dir.name) ?: continue
      array.put(entryJson(dir, manifest, activeId))
    }
    return array.toString()
  }

  fun readStoreJson(context: Context, rawId: String): String {
    val id = rawId.trim()
    if (!AssistantPackFormat.isValidSlug(id)) {
      return ""
    }
    val store = AssistantPackFormat.readJson(File(packDir(context, id), "store.json")) ?: return ""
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
      val store = AssistantPackFormat.readJson(storeFile)
        ?: AssistantPackFormat.buildStoreJson(
          id,
          activeName(context),
          "1.0",
          AssistantPackFormat.Bonding(),
        )
      val next = AssistantPackFormat.recordBonding(
        AssistantPackFormat.readBonding(store),
        event,
      )
      AssistantPackFormat.applyBondingToStore(store, next)
      writeAtomic(storeFile, store.toString(2))
    } catch (_: Throwable) {
      // Stats are best effort and never break the overlay.
    }
  }

  // -------------------------------------------------------------------------
  // File helpers
  // -------------------------------------------------------------------------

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

  private fun copyDir(source: File, target: File): Boolean {
    return try {
      if (!target.exists() && !target.mkdirs()) {
        false
      } else {
        var ok = true
        for (file in source.listFiles() ?: emptyArray()) {
          val next = File(target, file.name)
          if (file.isDirectory) {
            if (!copyDir(file, next)) {
              ok = false
              break
            }
          } else if (!copyFile(file, next)) {
            ok = false
            break
          }
        }
        ok
      }
    } catch (_: Throwable) {
      false
    }
  }

  // -------------------------------------------------------------------------
  // Bundled Rem pack and the old pets/ folder
  // -------------------------------------------------------------------------

  /** Copy `assets/assistants/rem/` into `filesDir/assistants/rem/` once. */
  @Synchronized
  fun ensureBundledRem(context: Context) {
    val target = packDir(context, AssistantPackFormat.DEFAULT_PACK_ID)
    val existing = AssistantPackFormat.validatePackDir(
      File(target, "pack"),
      AssistantPackFormat.DEFAULT_PACK_ID,
    )
    if (existing.manifest != null) {
      FloatingDebugLog.log("[PACK]", "Rem pack already installed and valid")
      migrateLegacyPets(context)
      ensureBundledBdMini(context)
      if (activePackId(context).isEmpty()) {
        saveActive(context, AssistantPackFormat.DEFAULT_PACK_ID)
      }
      return
    }
    val staging = newStaging(context)
    try {
      val copied = copyAssetTree(context, "assistants/${AssistantPackFormat.DEFAULT_PACK_ID}", staging)
      if (!copied) {
        FloatingDebugLog.log("[PACK]", "Rem asset copy failed")
        return
      }
      val packFolder = File(staging, "pack")
      val validation = AssistantPackFormat.validatePackDir(
        packFolder,
        AssistantPackFormat.DEFAULT_PACK_ID,
      )
      val manifest = validation.manifest
      if (manifest == null) {
        FloatingDebugLog.log("[PACK]", "Rem pack validation failed")
        return
      }
      val storeFile = File(staging, "store.json")
      if (!storeFile.isFile) {
        writeAtomic(
          storeFile,
          AssistantPackFormat.buildStoreJson(
            AssistantPackFormat.DEFAULT_PACK_ID,
            manifest.name,
            manifest.version,
            AssistantPackFormat.Bonding(),
          ).toString(2),
        )
      }
      if (!File(staging, "README.md").isFile) {
        writeAtomic(File(staging, "README.md"), AssistantPackFormat.buildReadme(manifest))
      }
      if (atomicInstall(target, staging)) {
        saveActive(context, AssistantPackFormat.DEFAULT_PACK_ID)
        FloatingDebugLog.log("[PACK]", "Rem pack installed from assets")
      } else {
        FloatingDebugLog.log("[PACK]", "Rem pack install failed")
      }
    } catch (_: Throwable) {
      // The bubble still works with the drawn styles.
      FloatingDebugLog.log("[PACK]", "Rem pack setup threw; drawn styles stay")
    } finally {
      staging.deleteRecursively()
    }
    migrateLegacyPets(context)
    ensureBundledBdMini(context)
  }

  /**
   * Copy `assets/assistants/bd-mini/` into the library once. The pack is
   * optional: this never changes the active pack, so Rem stays the default.
   */
  @Synchronized
  fun ensureBundledBdMini(context: Context) {
    val target = packDir(context, OPTIONAL_PACK_ID)
    val existing = AssistantPackFormat.validatePackDir(
      File(target, "pack"),
      OPTIONAL_PACK_ID,
    )
    if (existing.manifest != null) {
      return
    }
    val staging = newStaging(context)
    try {
      if (!copyAssetTree(context, "assistants/$OPTIONAL_PACK_ID", staging)) {
        FloatingDebugLog.log("[PACK]", "bd-mini asset copy failed")
        return
      }
      val manifest = AssistantPackFormat.validatePackDir(
        File(staging, "pack"),
        OPTIONAL_PACK_ID,
      ).manifest
      if (manifest == null) {
        FloatingDebugLog.log("[PACK]", "bd-mini pack validation failed")
        return
      }
      val storeFile = File(staging, "store.json")
      if (!storeFile.isFile) {
        writeAtomic(
          storeFile,
          AssistantPackFormat.buildStoreJson(
            OPTIONAL_PACK_ID,
            manifest.name,
            manifest.version,
            AssistantPackFormat.Bonding(),
          ).toString(2),
        )
      }
      if (!File(staging, "README.md").isFile) {
        writeAtomic(File(staging, "README.md"), AssistantPackFormat.buildReadme(manifest))
      }
      if (atomicInstall(target, staging)) {
        FloatingDebugLog.log("[PACK]", "bd-mini pack installed from assets (not active)")
      }
    } catch (_: Throwable) {
      // The optional pack is best effort; Rem still works.
    } finally {
      staging.deleteRecursively()
    }
  }

  /** Recursively copy one asset folder into `target`. */
  private fun copyAssetTree(
    context: Context,
    assetPath: String,
    target: File,
  ): Boolean {
    val children = runCatching { context.assets.list(assetPath) }.getOrNull()
      ?: return false
    if (children.isEmpty()) {
      return false
    }
    if (!target.exists() && !target.mkdirs()) {
      return false
    }
    for (name in children) {
      val childPath = "$assetPath/$name"
      val nested = runCatching { context.assets.list(childPath) }.getOrNull()
      val out = File(target, name)
      if (!nested.isNullOrEmpty()) {
        if (!copyAssetTree(context, childPath, out)) {
          return false
        }
        continue
      }
      context.assets.open(childPath).use { input ->
        FileOutputStream(out).use { output -> input.copyTo(output) }
      }
    }
    return true
  }

  /**
   * Move `filesDir/pets/<id>/` packs into the new `filesDir/assistants/`
   * library. A pack that already exists in the new library is left alone, and
   * the old folder is removed only after a successful copy.
   */
  @Synchronized
  fun migrateLegacyPets(context: Context) {
    try {
      val legacy = File(context.filesDir, AssistantPackFormat.LEGACY_LIBRARY_DIR)
      if (!legacy.isDirectory) {
        return
      }
      val dirs = legacy.listFiles()?.filter { it.isDirectory } ?: emptyList()
      for (dir in dirs) {
        val id = AssistantPackFormat.slugify(dir.name)
        if (!AssistantPackFormat.isValidSlug(id) || id == AssistantPackFormat.DEFAULT_PACK_ID) {
          continue
        }
        val target = packDir(context, id)
        val existing = AssistantPackFormat.validatePackDir(File(target, "pack"), id)
        if (existing.manifest != null) {
          continue
        }
        val staged = newStaging(context)
        try {
          if (!copyDir(dir, staged)) {
            continue
          }
          val validation = AssistantPackFormat.validatePackDir(File(staged, "pack"), id)
          if (validation.manifest != null && atomicInstall(target, staged)) {
            dir.deleteRecursively()
          }
        } finally {
          staged.deleteRecursively()
        }
      }
      runCatching { legacy.delete() }
    } catch (_: Throwable) {
      // Migration is best effort.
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

  private fun successJson(context: Context, id: String): String {
    val dir = packDir(context, id)
    val manifest = AssistantPackFormat.readManifest(File(dir, "pack"), id)
    return JSONObject().apply {
      put("ok", true)
      if (manifest != null) {
        put("pack", entryJson(dir, manifest, activePackId(context)))
      }
    }.toString()
  }

  /** Copy an Android 17 `content://` stream into a cache file first. */
  fun stagePickedZip(context: Context, input: InputStream): File? {
    val target = File(pickCacheDir(context), "pick-${UUID.randomUUID()}.zip")
    return try {
      var total = 0L
      input.use { source ->
        FileOutputStream(target).use { output ->
          val buffer = ByteArray(32 * 1024)
          while (true) {
            val read = source.read(buffer)
            if (read <= 0) {
              break
            }
            total += read
            if (total > MAX_PICKED_ZIP_BYTES) {
              target.delete()
              return null
            }
            output.write(buffer, 0, read)
          }
        }
      }
      target
    } catch (_: Throwable) {
      target.delete()
      null
    }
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
          if (entries > AssistantPackFormat.MAX_ZIP_ENTRIES) {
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
          // Hidden OS files (__MACOSX, .DS_Store) are skipped, not an error.
          val parts = rawName.split('/')
          if (parts.any { it.startsWith(".") } || rawName.contains("__MACOSX")) {
            zip.closeEntry()
            continue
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
              if (total > MAX_ZIP_BYTES) {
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

  /**
   * Find the folder that holds `pack.json`. Accepts a root-level pack.json
   * (`pack.json` next to the sheets), `pack/pack.json`, and the exported
   * `assistants/<id>/pack/pack.json` or `pets/<id>/pack/pack.json` layout.
   */
  private fun findPackRoot(staging: File): File? {
    val candidates = runCatching {
      staging.walkTopDown()
        .filter { it.isFile && it.name == "pack.json" }
        .toList()
    }.getOrDefault(emptyList())
    if (candidates.isEmpty()) {
      return null
    }
    val inPackFolder = candidates.firstOrNull { it.parentFile?.name == "pack" }
    if (inPackFolder != null) {
      return inPackFolder.parentFile
    }
    val withLibraryParent = candidates.firstOrNull {
      val parent = it.parentFile?.parentFile?.name
      parent == AssistantPackFormat.LIBRARY_DIR ||
        parent == AssistantPackFormat.LEGACY_LIBRARY_DIR
    }
    return withLibraryParent?.parentFile ?: candidates.first().parentFile
  }

  /**
   * Validate and install a `.zip` pack from any input stream. Returns a JSON
   * summary. Nothing is moved into `filesDir/assistants/` until every check
   * passes.
   */
  fun importZip(context: Context, input: InputStream): String {
    val staging = newStaging(context)
    try {
      val extractError = extractZip(input, staging)
      if (extractError != null) {
        return errorJson(extractError)
      }
      val sourceRoot = findPackRoot(staging)
        ?: return errorJson(
          "This .zip has no pack.json. Put pack.json and the 12 sheets at the top level, or inside pack/.",
        )
      // `sourceRoot` holds pack.json and the sheets. Copy it into the
      // canonical assistants/<id>/pack/ shape before installing.
      val packSource = if (File(sourceRoot, "pack.json").isFile) {
        sourceRoot
      } else {
        File(sourceRoot, "pack")
      }
      if (!File(packSource, "pack.json").isFile) {
        return errorJson("This .zip has no pack.json.")
      }
      val defaultId = if (sourceRoot == staging) {
        AssistantPackFormat.DEFAULT_PACK_ID
      } else {
        sourceRoot.name
      }
      val validation = AssistantPackFormat.validatePackDir(packSource, defaultId)
      val manifest = validation.manifest
      if (manifest == null) {
        return errorJson(validation.error ?: "This pack is not valid.")
      }
      val install = File(staging, ".install-${UUID.randomUUID()}")
      val installPack = File(install, "pack").apply { mkdirs() }
      if (!copyDir(packSource, installPack)) {
        return errorJson("Could not unpack the sheets.")
      }
      val storeSource = if (File(sourceRoot, "pack.json").isFile) {
        File(sourceRoot, "store.json")
      } else {
        File(sourceRoot, "store.json")
      }
      val store = AssistantPackFormat.readJson(storeSource) ?: JSONObject()
      store.put("schema", AssistantPackFormat.STORE_SCHEMA)
      store.put("id", manifest.id)
      store.put("name", manifest.name)
      if (!store.has("version")) {
        store.put("version", manifest.version)
      }
      AssistantPackFormat.applyBondingToStore(
        store,
        AssistantPackFormat.readBonding(store),
      )
      if (!writeAtomic(File(install, "store.json"), store.toString(2))) {
        return errorJson("Could not write store.json for this pack.")
      }
      if (!writeAtomic(File(install, "README.md"), AssistantPackFormat.buildReadme(manifest))) {
        return errorJson("Could not write README.md for this pack.")
      }
      // Make the renderer rely on the canonical grid, not the raw archive.
      writeAtomic(
        File(installPack, "pack.json"),
        AssistantPackFormat.manifestToJson(manifest).toString(2),
      )
      val target = packDir(context, manifest.id)
      if (!atomicInstall(target, install)) {
        return errorJson("Could not install the pack into app storage.")
      }
      saveActive(context, manifest.id)
      return successJson(context, manifest.id)
    } catch (t: Throwable) {
      return errorJson(t.message ?: "Could not import the pack.")
    } finally {
      staging.deleteRecursively()
    }
  }

  // -------------------------------------------------------------------------
  // PNG-only Studio builder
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
   * (strip auto-detected or explicit columns/rows) or many frame PNGs, which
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
        return errorJson("Enter an assistant name first.")
      }
      val slug = AssistantPackFormat.slugify(
        request.optString("slug", "").ifEmpty { name },
      )
      if (!AssistantPackFormat.isValidSlug(slug)) {
        return errorJson("Assistant name needs at least one letter or digit.")
      }
      val fps = AssistantPackFormat.clampFps(
        if (request.has("fps")) {
          request.optInt("fps", AssistantPackFormat.DEFAULT_FPS)
        } else {
          AssistantPackFormat.DEFAULT_FPS
        },
      )
      val statesReq = request.optJSONObject("states") ?: JSONObject()
      if (!statesReq.has("idle") || statesReq.isNull("idle")) {
        return errorJson("Add an idle image for the Idle state.")
      }
      val packFolder = File(staging, "pack").apply { mkdirs() }
      val specs = LinkedHashMap<String, AssistantPackFormat.SheetSpec>()

      for (state in AssistantPackFormat.STATES) {
        if (!statesReq.has(state) || statesReq.isNull(state)) {
          continue
        }
        val item = statesReq.optJSONObject(state)
          ?: return errorJson("Invalid PNG source for $state.")
        val mode = item.optString("mode", "sheet")
        val sheetName = AssistantPackFormat.SHEET_FILES[state] ?: "${state}_sheet.png"
        val sheetFile = File(packFolder, sheetName)

        if (mode == "frames") {
          val paths = item.optJSONArray("paths")
          if (paths == null || paths.length() == 0) {
            return errorJson("Pick at least one frame PNG for $state.")
          }
          if (paths.length() > AssistantPackFormat.MAX_FRAMES_PER_SHEET) {
            return errorJson("Too many frames for $state.")
          }
          val sources = ArrayList<File>()
          var maxWidth = 1
          var maxHeight = 1
          for (index in 0 until paths.length()) {
            val source = safeStudioFile(context, paths.optString(index, ""))
              ?: return errorJson("A frame PNG for $state is missing.")
            val size = AssistantPackFormat.pngSize(source)
              ?: return errorJson("A frame PNG for $state is not a valid PNG.")
            maxWidth = maxOf(maxWidth, size[0])
            maxHeight = maxOf(maxHeight, size[1])
            sources.add(source)
          }
          val count = sources.size
          val cellWidth = min(AssistantPackFormat.MAX_FRAME_PX, maxWidth).coerceAtLeast(1)
          val cellHeight = min(AssistantPackFormat.MAX_FRAME_PX, maxHeight).coerceAtLeast(1)
          var columns = item.optInt("columns", 0)
          if (columns <= 0 || columns > count) {
            columns = count
          }
          val rows = ceil(count.toDouble() / columns).toInt().coerceAtLeast(1)
          val sheet = Bitmap.createBitmap(
            cellWidth * columns,
            cellHeight * rows,
            Bitmap.Config.ARGB_8888,
          )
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
              FileOutputStream(sheetFile).use {
                sheet.compress(Bitmap.CompressFormat.PNG, 100, it)
              }
            } finally {
              sheet.recycle()
            }
            if (!saved) {
              return errorJson("Could not write the sheet for $state.")
            }
          } catch (_: Throwable) {
            if (!sheet.isRecycled) {
              sheet.recycle()
            }
            return errorJson("Could not stitch the frames for $state.")
          }
          specs[state] = AssistantPackFormat.SheetSpec(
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
          val size = AssistantPackFormat.pngSize(source)
            ?: return errorJson("The sheet PNG for $state is not a valid PNG.")
          val width = size[0]
          val height = size[1]
          var columns = item.optInt("columns", 0)
          var rows = item.optInt("rows", 0)
          if (columns <= 0 && rows <= 0) {
            val detected = AssistantPackFormat.detectGridFromPng(width, height)
              ?: return errorJson("Could not detect frames for $state. Set columns.")
            columns = detected[0]
            rows = detected[1]
          } else if (columns > 0 && rows <= 0) {
            rows = 1
          } else if (rows > 0 && columns <= 0) {
            columns = 1
          }
          if (columns < 1 || rows < 1 || width % columns != 0 || height % rows != 0) {
            return errorJson("The sheet PNG for $state does not divide into whole frames.")
          }
          if (!copyFile(source, sheetFile)) {
            return errorJson("Could not copy the sheet PNG for $state.")
          }
          specs[state] = AssistantPackFormat.SheetSpec(
            file = sheetName,
            frames = columns * rows,
            columns = columns,
            rows = rows,
            frameWidth = width / columns,
            frameHeight = height / rows,
            fps = fps,
          )
        }
      }

      val idleSpec = specs["idle"]
        ?: return errorJson("Add an idle image for the Idle state.")
      val idleFile = File(packFolder, idleSpec.file)
      // Every archive holds 12 sheets; untouched states copy idle.
      val fullSpecs = LinkedHashMap<String, AssistantPackFormat.SheetSpec>()
      for (state in AssistantPackFormat.STATES) {
        val existing = specs[state]
        if (existing != null) {
          fullSpecs[state] = existing
          continue
        }
        val copyName = AssistantPackFormat.SHEET_FILES[state] ?: "${state}_sheet.png"
        val copyTarget = File(packFolder, copyName)
        if (!copyFile(idleFile, copyTarget)) {
          return errorJson("Could not copy idle_sheet.png for $state.")
        }
        fullSpecs[state] = idleSpec.copy(file = copyName, fallbackOf = "idle")
      }

      val draft = AssistantPackFormat.Manifest(
        id = slug,
        name = name,
        version = "1.0",
        fps = fps,
        states = fullSpecs,
        source = "studio",
        createdAt = AssistantPackFormat.todayKey(),
      )
      writeAtomic(
        File(packFolder, "pack.json"),
        AssistantPackFormat.manifestToJson(draft).toString(2),
      )
      val validation = AssistantPackFormat.validatePackDir(packFolder, slug)
      val manifest = validation.manifest
        ?: return errorJson(validation.error ?: "The built pack is not valid.")
      writeAtomic(
        File(packFolder, "pack.json"),
        AssistantPackFormat.manifestToJson(manifest).toString(2),
      )

      val previousStore = AssistantPackFormat.readJson(File(packDir(context, slug), "store.json"))
      val store = AssistantPackFormat.buildStoreJson(
        slug,
        name,
        manifest.version,
        AssistantPackFormat.readBonding(previousStore),
      )
      if (!writeAtomic(File(staging, "store.json"), store.toString(2))) {
        return errorJson("Could not write store.json.")
      }
      if (!writeAtomic(File(staging, "README.md"), AssistantPackFormat.buildReadme(manifest))) {
        return errorJson("Could not write README.md.")
      }

      val target = packDir(context, slug)
      if (!atomicInstall(target, staging)) {
        return errorJson("Could not save the pack in app storage.")
      }
      saveActive(context, slug)
      return JSONObject().apply {
        put("ok", true)
        put("pack", entryJson(target, manifest, slug))
        put("manifest", AssistantPackFormat.manifestToJson(manifest))
      }.toString()
    } catch (t: Throwable) {
      return errorJson(t.message ?: "Could not build the assistant pack.")
    } finally {
      staging.deleteRecursively()
    }
  }

  /** Describe a copied picker PNG for the Studio UI. */
  fun describeStudioPng(file: File, displayName: String): JSONObject? {
    val size = AssistantPackFormat.pngSize(file) ?: return null
    if (size[0] > AssistantPackFormat.MAX_SHEET_DIMENSION ||
      size[1] > AssistantPackFormat.MAX_SHEET_DIMENSION
    ) {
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

  /**
   * Copy one picked PNG stream into the Studio cache. Android 17 document
   * providers can close a stream early, so the whole file is copied first and
   * checked after.
   */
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
   * Pack `assistants/<id>/` into `<id>-pack.zip` in the app cache. The entry
   * names match the library layout:
   *   assistants/<id>/pack/pack.json
   *   assistants/<id>/pack/<state>_sheet.png (12)
   *   assistants/<id>/store.json
   *   assistants/<id>/README.md
   */
  fun exportZip(context: Context, rawId: String): ZipOutcome {
    val id = rawId.trim().ifEmpty { activePackId(context) }
    if (!AssistantPackFormat.isValidSlug(id)) {
      return ZipOutcome(false, "Pick an assistant to export first.", null)
    }
    val dir = packDir(context, id)
    val manifest = AssistantPackFormat.readManifest(File(dir, "pack"), id)
      ?: return ZipOutcome(false, "This assistant is not in the library.", null)
    val exportDir = File(context.cacheDir, EXPORT_DIR).apply { mkdirs() }
    val zipFile = File(exportDir, "$id-pack.zip")
    val idleFile = File(dir, "pack/idle_sheet.png")
    val entries = ArrayList<Pair<String, File>>()
    entries.add("assistants/$id/pack/pack.json" to File(dir, "pack/pack.json"))
    for (state in AssistantPackFormat.STATES) {
      val canonical = AssistantPackFormat.SHEET_FILES[state] ?: "${state}_sheet.png"
      val declared = manifest.states[state]?.file ?: canonical
      val candidate = File(dir, "pack/$declared")
      val source = if (candidate.isFile) candidate else idleFile
      entries.add("assistants/$id/pack/$canonical" to source)
    }
    val storeFile = File(dir, "store.json")
    if (!storeFile.isFile) {
      writeAtomic(
        storeFile,
        AssistantPackFormat.buildStoreJson(
          id,
          manifest.name,
          manifest.version,
          AssistantPackFormat.Bonding(),
        ).toString(2),
      )
    }
    entries.add("assistants/$id/store.json" to storeFile)
    val readmeFile = File(dir, "README.md")
    if (!readmeFile.isFile) {
      writeAtomic(readmeFile, AssistantPackFormat.buildReadme(manifest))
    }
    entries.add("assistants/$id/README.md" to readmeFile)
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
