package com.bdfloating.floating

import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.Canvas
import android.graphics.Paint
import android.graphics.Rect
import android.graphics.RectF
import java.io.File
import kotlin.math.max
import kotlin.math.min

/**
 * 8 GB RAM-safe sprite-sheet renderer for the floating bubble.
 *
 * Finished packs hold 12 high-resolution PNG sheets (10-20 MB on disk). This
 * renderer never decodes them all:
 *  - only the active state's sheet is decoded (plus idle as a fallback);
 *  - BitmapFactory downsamples with `inSampleSize` so one frame is at most
 *    256x256 px on its long side;
 *  - frames are cut into small bitmaps and the big sheet is recycled at once;
 *  - the previous state's frames are recycled on every state swap;
 *  - `release()` frees every bitmap when the overlay stops.
 */
class PetSpriteRenderer(private val packDir: File?) {
  private var manifest: PetPackFormat.Manifest? = null
  private var state: String = "idle"
  private var frames: List<Bitmap> = emptyList()
  private var frameIndex: Int = 0
  private var frameDurationMs: Long = 100L
  private var lastAdvanceAt: Long = 0L
  private var ready: Boolean = false
  private val dst = RectF()
  private val src = Rect()
  private val paint = Paint(Paint.FILTER_BITMAP_FLAG or Paint.ANTI_ALIAS_FLAG)

  init {
    loadPack()
  }

  fun hasFrames(): Boolean = ready && frames.isNotEmpty()

  fun activeState(): String = state

  fun frameCount(): Int = frames.size

  private fun loadPack() {
    releaseFrames()
    manifest = null
    ready = false
    val dir = packDir ?: return
    val loaded = PetPackFormat.readManifest(dir, dir.parentFile?.name ?: PetPackFormat.DEFAULT_PACK_ID)
      ?: return
    manifest = loaded
    loadState("idle")
  }

  /** Re-read pack.json (for example after the user activates another pack). */
  fun reload() {
    state = "idle"
    frameIndex = 0
    lastAdvanceAt = 0L
    loadPack()
  }

  /**
   * Switch the active sheet. When the requested state is missing, unknown or
   * its PNG is absent, the idle sheet is used instead.
   */
  fun setState(next: String) {
    val clean = if (next in PetPackFormat.STATES) next else "idle"
    if (clean == state && frames.isNotEmpty()) {
      return
    }
    state = clean
    frameIndex = 0
    loadState(clean)
    lastAdvanceAt = 0L
  }

  private fun loadState(requested: String) {
    releaseFrames()
    ready = false
    val m = manifest ?: return
    val dir = packDir ?: return
    val sheet = m.resolve(requested) ?: return
    var decoded = decodeSheet(File(dir, sheet.file), sheet)
    if (decoded.isEmpty() && requested != "idle") {
      val idle = m.states["idle"] ?: return
      decoded = decodeSheet(File(dir, idle.file), idle)
    }
    if (decoded.isEmpty()) {
      return
    }
    frames = decoded
    frameDurationMs = (1000L / max(1, sheet.fps)).coerceIn(33L, 1000L)
    frameIndex = 0
    ready = true
  }

  private fun decodeSheet(file: File, sheet: PetPackFormat.SheetSpec): List<Bitmap> {
    if (!file.isFile || file.length() <= 0L || file.length() > PetPackFormat.MAX_SHEET_BYTES) {
      return emptyList()
    }
    return try {
      val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
      BitmapFactory.decodeFile(file.absolutePath, bounds)
      val width = bounds.outWidth
      val height = bounds.outHeight
      if (width <= 0 || height <= 0) {
        return emptyList()
      }
      val columns = sheet.columns.coerceAtLeast(1)
      val rows = sheet.rows.coerceAtLeast(1)
      if (width % columns != 0 || height % rows != 0) {
        return emptyList()
      }
      val cellWidth = width / columns
      val cellHeight = height / rows
      // Downsample only enough to keep one frame at or under 256 px.
      val maxSide = max(cellWidth, cellHeight)
      var sample = 1
      while (maxSide / (sample * 2) >= PetPackFormat.MAX_FRAME_PX) {
        sample *= 2
      }
      val options = BitmapFactory.Options().apply {
        inSampleSize = sample
        inPreferredConfig = Bitmap.Config.ARGB_8888
      }
      val sheetBitmap = BitmapFactory.decodeFile(file.absolutePath, options) ?: return emptyList()
      val scaledCellWidth = max(1, sheetBitmap.width / columns)
      val scaledCellHeight = max(1, sheetBitmap.height / rows)
      val totalCells = columns * rows
      val count = sheet.frames.coerceAtLeast(1).coerceAtMost(totalCells)
      val result = ArrayList<Bitmap>(count)
      try {
        for (index in 0 until count) {
          val column = index % columns
          val row = index / columns
          if (row >= rows) {
            break
          }
          val left = column * scaledCellWidth
          val top = row * scaledCellHeight
          if (left + scaledCellWidth > sheetBitmap.width || top + scaledCellHeight > sheetBitmap.height) {
            break
          }
          val frame = Bitmap.createBitmap(sheetBitmap, left, top, scaledCellWidth, scaledCellHeight)
          val copy = frame.copy(Bitmap.Config.ARGB_8888, false)
          if (copy != null) {
            result.add(copy)
          }
          if (frame !== copy && frame !== sheetBitmap) {
            frame.recycle()
          }
        }
      } catch (_: Throwable) {
        // A broken sheet never crashes the bubble.
      } finally {
        if (!sheetBitmap.isRecycled) {
          sheetBitmap.recycle()
        }
      }
      result
    } catch (_: Throwable) {
      emptyList()
    }
  }

  /**
   * Move the frame clock forward. Returns true when the visible frame
   * changed, so the view only invalidates on a new frame.
   */
  fun advance(nowMs: Long): Boolean {
    if (!ready || frames.size <= 1) {
      return false
    }
    if (lastAdvanceAt == 0L) {
      lastAdvanceAt = nowMs
      return false
    }
    val elapsed = nowMs - lastAdvanceAt
    if (elapsed < frameDurationMs) {
      return false
    }
    val steps = (elapsed / frameDurationMs).toInt().coerceAtLeast(1)
    frameIndex = (frameIndex + steps) % frames.size
    lastAdvanceAt = nowMs - (elapsed % frameDurationMs)
    return true
  }

  /**
   * Draw the current frame inside `bounds`. `mirror` flips the sprite
   * horizontally (used when the bubble sits on the right edge so the pet
   * faces inward). Returns false when no frame is ready, so the view can draw
   * its ring or single image instead.
   */
  fun draw(canvas: Canvas, bounds: RectF, mirror: Boolean): Boolean {
    if (!ready || frames.isEmpty()) {
      return false
    }
    val frame = frames[frameIndex.coerceIn(0, frames.size - 1)]
    if (frame.isRecycled || frame.width <= 0 || frame.height <= 0) {
      return false
    }
    val scale = min(bounds.width() / frame.width, bounds.height() / frame.height)
    if (scale <= 0f) {
      return false
    }
    val drawWidth = frame.width * scale
    val drawHeight = frame.height * scale
    val left = bounds.centerX() - drawWidth / 2f
    val top = bounds.centerY() - drawHeight / 2f
    dst.set(left, top, left + drawWidth, top + drawHeight)
    src.set(0, 0, frame.width, frame.height)
    val save = canvas.save()
    if (mirror) {
      canvas.scale(-1f, 1f, bounds.centerX(), bounds.centerY())
    }
    canvas.drawBitmap(frame, src, dst, paint)
    canvas.restoreToCount(save)
    return true
  }

  private fun releaseFrames() {
    for (frame in frames) {
      if (!frame.isRecycled) {
        runCatching { frame.recycle() }
      }
    }
    frames = emptyList()
    frameIndex = 0
    ready = false
  }

  /** Free every bitmap. Called when the bubble is released or destroyed. */
  fun release() {
    releaseFrames()
    manifest = null
    lastAdvanceAt = 0L
  }
}
