package com.bdfloating.floating

import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Paint
import android.graphics.Path
import android.graphics.RectF
import kotlin.math.sin

/**
 * AntiGem-style chibi Rem, drawn with plain Canvas calls.
 *
 * She is a free-standing maid character: sky-blue bob with a long bang over
 * one eye, a pink X hairpin and ribbon, a white frilled headband, one big
 * blue eye, and a black dress with a white apron. The dressed figure is about
 * 1 : 0.72 wide to tall, so the bubble never crops her.
 *
 * All paints live in this object, so a frame does not allocate.
 */
object RemCharacterRenderer {

  private const val SKIN = 0xFFFFE3D3.toInt()
  private const val SKIN_SHADE = 0xFFF2C7B4.toInt()
  private const val HAIR = 0xFF9EDBF0.toInt()
  private const val HAIR_DARK = 0xFF6EC0DC.toInt()
  private const val HAIR_LIGHT = 0xFFC9EEF9.toInt()
  private const val DRESS = 0xFF23252C.toInt()
  private const val DRESS_LIGHT = 0xFF3A3D47.toInt()
  private const val APRON = 0xFFF7F7FA.toInt()
  private const val APRON_SHADE = 0xFFDDE1E9.toInt()
  private const val RIBBON = 0xFFF27BA4.toInt()
  private const val EYE = 0xFF2F7CE0.toInt()
  private const val EYE_DARK = 0xFF1B4F99.toInt()
  private const val MOUTH = 0xFF8C3B4A.toInt()

  private val fill = Paint(Paint.ANTI_ALIAS_FLAG).apply { style = Paint.Style.FILL }
  private val stroke = Paint(Paint.ANTI_ALIAS_FLAG).apply { style = Paint.Style.STROKE }
  private val path = Path()
  private val oval = RectF()

  /** Overall look for one frame. */
  data class Frame(
    /** 0..1 loop position, for the breathing bob and sparkles. */
    val phase: Float = 0f,
    /** 1 = eyes open, 0 = closed. */
    val eyeOpen: Float = 1f,
    /** 0..1 how far the mouth is open while she speaks. */
    val mouth: Float = 0f,
    /** "idle", "thinking", "speaking", "sleeping", "happy" or "error". */
    val state: String = "idle",
    /** Small extra lift for a happy hop, in fraction of the height. */
    val hop: Float = 0f,
  )

  fun draw(canvas: Canvas, left: Float, top: Float, width: Float, height: Float, frame: Frame) {
    if (width <= 2f || height <= 2f) {
      return
    }
    val cx = left + width / 2f
    // Keep her proportions: draw on a grid of `unit` then scale.
    val unit = minOf(width / 72f, height / 100f)
    val bodyTop = top + height * 0.02f + frame.hop * height
    val bob = sin(frame.phase * TWO_PI).toFloat() * unit * 0.6f
    val tilt = when (frame.state) {
      "thinking" -> 4f
      "sleeping" -> 3.5f
      "happy" -> -3f
      else -> sin(frame.phase * TWO_PI).toFloat() * 1.2f
    }

    // Ground shadow, so she looks free-standing instead of floating flat.
    fill.color = 0x33000000
    oval(cx - unit * 20f, bodyTop + unit * 94f, cx + unit * 20f, bodyTop + unit * 101f)
    canvas.drawOval(oval, fill)

    val save = canvas.save()
    canvas.translate(cx, bodyTop + bob)
    canvas.rotate(tilt, 0f, unit * 50f)

    drawDress(canvas, unit)
    drawHead(canvas, unit, frame)
    drawHair(canvas, unit, frame)

    if (frame.state == "speaking" || frame.state == "thinking") {
      drawSparkles(canvas, unit, frame.phase)
    }
    canvas.restoreToCount(save)
  }

  /** Fill a rounded rectangle. */
  private fun rrect(
    canvas: Canvas,
    l: Float,
    t: Float,
    r: Float,
    b: Float,
    radius: Float,
  ) {
    oval.set(l, t, r, b)
    canvas.drawRoundRect(oval, radius, radius, fill)
  }

  /** Prepare [oval] with new bounds and return it, for drawOval and drawArc. */
  private fun oval(l: Float, t: Float, r: Float, b: Float): RectF {
    oval.set(l, t, r, b)
    return oval
  }

  private fun drawDress(canvas: Canvas, u: Float) {
    // Legs.
    fill.color = SKIN_SHADE
    rrect(canvas, -u * 9f, u * 78f, -u * 2f, u * 92f, u * 3f)
    rrect(canvas, u * 2f, u * 78f, u * 9f, u * 92f, u * 3f)

    // Skirt.
    path.reset()
    path.moveTo(-u * 10f, u * 54f)
    path.lineTo(u * 10f, u * 54f)
    path.lineTo(u * 20f, u * 84f)
    path.quadTo(0f, u * 89f, -u * 20f, u * 84f)
    path.close()
    fill.color = DRESS
    canvas.drawPath(path, fill)

    // Bodice.
    rrect(canvas, -u * 10f, u * 40f, u * 10f, u * 58f, u * 4f)

    // Apron.
    path.reset()
    path.moveTo(-u * 7.5f, u * 50f)
    path.lineTo(u * 7.5f, u * 50f)
    path.lineTo(u * 13f, u * 82f)
    path.quadTo(0f, u * 86f, -u * 13f, u * 82f)
    path.close()
    fill.color = APRON
    canvas.drawPath(path, fill)
    fill.color = APRON_SHADE
    oval.set(-u * 5f, u * 44f, u * 5f, u * 50f)
    canvas.drawRect(oval, fill)

    // Collar and its ribbon.
    fill.color = APRON
    rrect(canvas, -u * 11f, u * 38f, u * 11f, u * 45f, u * 3f)
    fill.color = RIBBON
    canvas.drawCircle(0f, u * 43f, u * 2.4f, fill)
    path.reset()
    path.moveTo(-u * 1f, u * 43f)
    path.lineTo(-u * 7f, u * 39f)
    path.lineTo(-u * 7f, u * 47f)
    path.close()
    canvas.drawPath(path, fill)
    path.reset()
    path.moveTo(u * 1f, u * 43f)
    path.lineTo(u * 7f, u * 39f)
    path.lineTo(u * 7f, u * 47f)
    path.close()
    canvas.drawPath(path, fill)

    // Arms, with a small hand each.
    fill.color = DRESS
    rrect(canvas, -u * 17f, u * 41f, -u * 11f, u * 60f, u * 3f)
    rrect(canvas, u * 11f, u * 41f, u * 17f, u * 60f, u * 3f)
    fill.color = SKIN
    canvas.drawCircle(-u * 14f, u * 62f, u * 3.4f, fill)
    canvas.drawCircle(u * 14f, u * 62f, u * 3.4f, fill)

    // Cuffs.
    fill.color = APRON
    rrect(canvas, -u * 17.5f, u * 56f, -u * 10.5f, u * 60f, u * 2f)
    rrect(canvas, u * 10.5f, u * 56f, u * 17.5f, u * 60f, u * 2f)

    // Belt.
    fill.color = DRESS_LIGHT
    oval.set(-u * 11f, u * 54f, u * 11f, u * 57f)
    canvas.drawRect(oval, fill)
  }

  private fun drawHead(canvas: Canvas, u: Float, frame: Frame) {
    // Face.
    fill.color = SKIN
    canvas.drawOval(oval(-u * 14f, u * 8f, u * 14f, u * 40f), fill)

    // One big open blue eye on the free side; the other sits under the bang.
    val eyeOpen = frame.eyeOpen.coerceIn(0f, 1f)
    if (eyeOpen < 0.2f) {
      stroke.color = EYE_DARK
      stroke.strokeWidth = u * 1.2f
      stroke.strokeCap = Paint.Cap.ROUND
      canvas.drawLine(u * 1.5f, u * 27f, u * 8.5f, u * 27f, stroke)
      canvas.drawLine(-u * 8f, u * 27f, -u * 3f, u * 27f, stroke)
    } else {
      fill.color = 0xFFFFFFFF.toInt()
      canvas.drawOval(oval(u * 1.5f, u * 23f, u * 9f, u * 32f), fill)
      fill.color = EYE
      canvas.drawOval(oval(u * 3.4f, u * 24f, u * 8.2f, u * 31.5f), fill)
      fill.color = EYE_DARK
      canvas.drawCircle(u * 5.8f, u * 27.8f, u * 1.7f * eyeOpen, fill)
      fill.color = Color.WHITE
      canvas.drawCircle(u * 4.7f, u * 25.8f, u * 1.1f, fill)

      // The second eye, mostly hidden by the bang.
      fill.color = EYE
      canvas.drawOval(oval(-u * 8f, u * 25f, -u * 3.4f, u * 31f), fill)
      fill.color = Color.WHITE
      canvas.drawCircle(-u * 6.8f, u * 26.5f, u * 0.9f, fill)
    }

    // Blush.
    fill.color = 0x55F27BA4
    canvas.drawOval(oval(-u * 12f, u * 30f, -u * 6f, u * 33.5f), fill)
    canvas.drawOval(oval(u * 6f, u * 30f, u * 12f, u * 33.5f), fill)

    // Mouth: a small smile, open a little while she speaks.
    val mouthOpen = frame.mouth.coerceIn(0f, 1f)
    if (mouthOpen > 0.05f) {
      fill.color = MOUTH
      canvas.drawOval(oval(-u * 2.2f, u * 33f, u * 2.2f, u * (33.5f + 3f * mouthOpen)), fill)
    } else {
      stroke.color = MOUTH
      stroke.strokeWidth = u * 0.9f
      stroke.strokeCap = Paint.Cap.ROUND
      canvas.drawArc(oval(-u * 2.4f, u * 31.5f, u * 2.4f, u * 35.5f), 20f, 140f, false, stroke)
    }
  }

  private fun drawHair(canvas: Canvas, u: Float, _frame: Frame) {
    // Back of the bob.
    fill.color = HAIR_DARK
    canvas.drawOval(oval(-u * 17f, u * 2f, u * 17f, u * 46f), fill)

    // Top and sides.
    fill.color = HAIR
    path.reset()
    path.moveTo(-u * 16f, u * 26f)
    path.quadTo(-u * 17f, u * 3f, 0f, u * 2f)
    path.quadTo(u * 17f, u * 3f, u * 16f, u * 26f)
    path.quadTo(u * 14f, u * 16f, u * 8f, u * 14f)
    path.quadTo(u * 2f, u * 12f, -u * 3f, u * 15f)
    path.quadTo(-u * 12f, u * 18f, -u * 16f, u * 26f)
    path.close()
    canvas.drawPath(path, fill)

    // Long bang over the left eye.
    path.reset()
    path.moveTo(-u * 2f, u * 10f)
    path.quadTo(-u * 14f, u * 12f, -u * 15f, u * 30f)
    path.quadTo(-u * 10f, u * 20f, -u * 1f, u * 18f)
    path.close()
    canvas.drawPath(path, fill)

    // Side locks.
    rrect(canvas, -u * 17f, u * 18f, -u * 13f, u * 40f, u * 2f)
    rrect(canvas, u * 13f, u * 18f, u * 17f, u * 40f, u * 2f)

    // Hair shine.
    fill.color = HAIR_LIGHT
    path.reset()
    path.moveTo(-u * 9f, u * 8f)
    path.quadTo(0f, u * 5f, u * 8f, u * 8f)
    path.quadTo(0f, u * 8f, -u * 9f, u * 10f)
    path.close()
    canvas.drawPath(path, fill)

    // Frilled white headband.
    fill.color = APRON
    path.reset()
    path.moveTo(-u * 15f, u * 6f)
    path.quadTo(0f, u * 0f, u * 15f, u * 6f)
    path.quadTo(0f, u * 10f, -u * 15f, u * 6f)
    path.close()
    canvas.drawPath(path, fill)
    fill.color = APRON_SHADE
    canvas.drawCircle(-u * 11f, u * 4.5f, u * 1.5f, fill)
    canvas.drawCircle(-u * 4f, u * 2.4f, u * 1.5f, fill)
    canvas.drawCircle(u * 4f, u * 2.4f, u * 1.5f, fill)
    canvas.drawCircle(u * 11f, u * 4.5f, u * 1.5f, fill)

    // Pink X hairpin.
    stroke.color = RIBBON
    stroke.strokeWidth = u * 1.8f
    stroke.strokeCap = Paint.Cap.ROUND
    canvas.drawLine(-u * 13f, u * 11f, -u * 9f, u * 15f, stroke)
    canvas.drawLine(-u * 9f, u * 11f, -u * 13f, u * 15f, stroke)

    // Pink ribbon on the headband.
    fill.color = RIBBON
    path.reset()
    path.moveTo(u * 8f, u * 3f)
    path.lineTo(u * 15f, u * 0f)
    path.lineTo(u * 15f, u * 6f)
    path.close()
    canvas.drawPath(path, fill)
    canvas.drawCircle(u * 8f, u * 3f, u * 1.6f, fill)
  }

  private fun drawSparkles(canvas: Canvas, u: Float, phase: Float) {
    fill.color = 0xFFBFEFFF.toInt()
    for (i in 0 until 3) {
      val angle = (phase + i / 3f) * TWO_PI
      val baseX = -24f + 6f * i
      val baseY = 6f + 8f * i
      val x = (baseX + sin(angle) * 1.5f) * u
      val y = (baseY + sin(angle * 1.7f) * 1.5f) * u
      val r = u * (1.2f + 0.4f * i)
      path.reset()
      path.moveTo(x, y - r)
      path.lineTo(x + r * 0.35f, y - r * 0.35f)
      path.lineTo(x + r, y)
      path.lineTo(x + r * 0.35f, y + r * 0.35f)
      path.lineTo(x, y + r)
      path.lineTo(x - r * 0.35f, y + r * 0.35f)
      path.lineTo(x - r, y)
      path.lineTo(x - r * 0.35f, y - r * 0.35f)
      path.close()
      canvas.drawPath(path, fill)
    }
  }

  private const val TWO_PI = (Math.PI * 2).toFloat()
}
