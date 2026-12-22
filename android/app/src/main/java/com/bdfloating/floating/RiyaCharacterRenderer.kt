package com.bdfloating.floating

import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Paint
import android.graphics.Path
import android.graphics.RectF
import kotlin.math.sin

/**
 * Riya, the playful Indian demon girl, drawn with plain Canvas calls.
 *
 * Red demon skin, medium black horns, long black hair with a red bindi, a
 * white saree and a heart-tipped tail that sways, curls and points with her
 * mood. About 1 : 0.72 wide to tall, so the bubble never crops her.
 *
 * All paints live in this object, so a frame does not allocate.
 */
object RiyaCharacterRenderer {

  private const val SKIN = 0xFFE2564A.toInt()
  private const val SKIN_SHADE = 0xFFC2403A.toInt()
  private const val HAIR = 0xFF17161C.toInt()
  private const val HAIR_LIGHT = 0xFF3A3742.toInt()
  private const val HORN = 0xFF2A2630.toInt()
  private const val HORN_LIGHT = 0xFF4A4453.toInt()
  private const val SAREE = 0xFFF7F5F2.toInt()
  private const val SAREE_SHADE = 0xFFDDD8D2.toInt()
  private const val TRIM = 0xFFD4AF37.toInt()
  private const val BINDI = 0xFFD3212C.toInt()
  private const val EYE = 0xFFFFD166.toInt()
  private const val EYE_DARK = 0xFF8C5A1F.toInt()
  private const val MOUTH = 0xFF7A2430.toInt()
  private const val TAIL = 0xFFC2403A.toInt()

  private val fill = Paint(Paint.ANTI_ALIAS_FLAG).apply { style = Paint.Style.FILL }
  private val stroke = Paint(Paint.ANTI_ALIAS_FLAG).apply { style = Paint.Style.STROKE }
  private val path = Path()
  private val oval = RectF()

  private fun rrect(canvas: Canvas, l: Float, t: Float, r: Float, b: Float, radius: Float) {
    oval.set(l, t, r, b)
    canvas.drawRoundRect(oval, radius, radius, fill)
  }

  private fun oval(l: Float, t: Float, r: Float, b: Float): RectF {
    oval.set(l, t, r, b)
    return oval
  }

  fun draw(
    canvas: Canvas,
    left: Float,
    top: Float,
    width: Float,
    height: Float,
    frame: RemCharacterRenderer.Frame,
  ) {
    if (width <= 2f || height <= 2f) {
      return
    }
    val cx = left + width / 2f
    val unit = minOf(width / 72f, height / 100f)
    val bodyTop = top + height * 0.02f + frame.hop * height
    val wave = sin(frame.phase * TWO_PI).toFloat()
    val bob = wave * unit * 0.7f
    val tilt = when (frame.state) {
      "thinking" -> 4f
      "sleeping" -> 4f
      "happy" -> -3f
      "teasing" -> wave * 3f
      "surprised" -> -2f
      else -> wave * 1.1f
    }

    fill.color = 0x33000000
    oval(cx - unit * 20f, bodyTop + unit * 94f, cx + unit * 20f, bodyTop + unit * 101f)
    canvas.drawOval(oval, fill)

    val save = canvas.save()
    canvas.translate(cx, bodyTop + bob)
    canvas.rotate(tilt, 0f, unit * 50f)

    drawTail(canvas, unit, frame, wave)
    drawBody(canvas, unit)
    drawHead(canvas, unit, frame)
    drawHair(canvas, unit)
    canvas.restoreToCount(save)
  }

  /** Heart-tipped tail: sway when idle, curl when teasing, point when happy. */
  private fun drawTail(
    canvas: Canvas,
    u: Float,
    frame: RemCharacterRenderer.Frame,
    wave: Float,
  ) {
    stroke.color = TAIL
    stroke.strokeWidth = u * 3f
    stroke.strokeCap = Paint.Cap.ROUND
    val lift = when (frame.state) {
      "teasing" -> -u * 10f
      "happy" -> -u * 14f
      "sleeping" -> u * 6f
      else -> wave * u * 3f
    }
    path.reset()
    path.moveTo(u * 8f, u * 72f)
    path.cubicTo(
      u * 24f,
      u * 70f,
      u * 26f,
      u * (48f + lift / u),
      u * 14f,
      u * (40f + lift / u),
    )
    canvas.drawPath(path, stroke)

    // Heart tip.
    val hx = u * 14f
    val hy = u * (36f + lift / u)
    fill.color = 0xFFF0556A.toInt()
    canvas.drawCircle(hx - u * 2.2f, hy, u * 2.2f, fill)
    canvas.drawCircle(hx + u * 2.2f, hy, u * 2.2f, fill)
    path.reset()
    path.moveTo(hx - u * 4.2f, hy + u * 1.2f)
    path.lineTo(hx + u * 4.2f, hy + u * 1.2f)
    path.lineTo(hx, hy + u * 6f)
    path.close()
    canvas.drawPath(path, fill)
  }

  private fun drawBody(canvas: Canvas, u: Float) {
    // Legs.
    fill.color = SKIN_SHADE
    rrect(canvas, -u * 8f, u * 80f, -u * 2f, u * 93f, u * 3f)
    rrect(canvas, u * 2f, u * 80f, u * 8f, u * 93f, u * 3f)

    // White saree skirt with a gold border.
    path.reset()
    path.moveTo(-u * 10f, u * 54f)
    path.lineTo(u * 10f, u * 54f)
    path.lineTo(u * 19f, u * 86f)
    path.quadTo(0f, u * 90f, -u * 19f, u * 86f)
    path.close()
    fill.color = SAREE
    canvas.drawPath(path, fill)
    fill.color = TRIM
    path.reset()
    path.moveTo(-u * 19f, u * 86f)
    path.quadTo(0f, u * 90f, u * 19f, u * 86f)
    path.lineTo(u * 18f, u * 83f)
    path.quadTo(0f, u * 87f, -u * 18f, u * 83f)
    path.close()
    canvas.drawPath(path, fill)

    // Blouse.
    fill.color = SKIN
    rrect(canvas, -u * 9f, u * 40f, u * 9f, u * 56f, u * 4f)
    fill.color = SAREE_SHADE
    rrect(canvas, -u * 9f, u * 44f, u * 9f, u * 48f, u * 2f)

    // Saree pallu over one shoulder.
    path.reset()
    path.moveTo(-u * 9f, u * 40f)
    path.lineTo(-u * 2f, u * 38f)
    path.lineTo(u * 6f, u * 62f)
    path.lineTo(-u * 1f, u * 64f)
    path.close()
    fill.color = SAREE
    canvas.drawPath(path, fill)

    // Arms and hands.
    fill.color = SKIN
    rrect(canvas, -u * 16f, u * 42f, -u * 10f, u * 60f, u * 3f)
    rrect(canvas, u * 10f, u * 42f, u * 16f, u * 60f, u * 3f)
    canvas.drawCircle(-u * 13f, u * 62f, u * 3.2f, fill)
    canvas.drawCircle(u * 13f, u * 62f, u * 3.2f, fill)

    // Gold bangles.
    fill.color = TRIM
    rrect(canvas, -u * 16.4f, u * 55f, -u * 9.6f, u * 58f, u * 1.5f)
    rrect(canvas, u * 9.6f, u * 55f, u * 16.4f, u * 58f, u * 1.5f)
  }

  private fun drawHead(canvas: Canvas, u: Float, frame: RemCharacterRenderer.Frame) {
    // Face.
    fill.color = SKIN
    canvas.drawOval(oval(-u * 14f, u * 8f, u * 14f, u * 41f), fill)

    // Horns.
    fill.color = HORN
    path.reset()
    path.moveTo(-u * 11f, u * 10f)
    path.lineTo(-u * 8f, u * -2f)
    path.lineTo(-u * 4f, u * 9f)
    path.close()
    canvas.drawPath(path, fill)
    path.reset()
    path.moveTo(u * 11f, u * 10f)
    path.lineTo(u * 8f, u * -2f)
    path.lineTo(u * 4f, u * 9f)
    path.close()
    canvas.drawPath(path, fill)
    fill.color = HORN_LIGHT
    canvas.drawCircle(-u * 8f, u * 0f, u * 1.4f, fill)
    canvas.drawCircle(u * 8f, u * 0f, u * 1.4f, fill)

    // Eyes: big amber with a slit pupil, closed when blinking or sleepy.
    val open = if (frame.state == "sleeping") 0f else frame.eyeOpen.coerceIn(0f, 1f)
    if (open < 0.2f) {
      stroke.color = EYE_DARK
      stroke.strokeWidth = u * 1.2f
      stroke.strokeCap = Paint.Cap.ROUND
      canvas.drawLine(-u * 9f, u * 27f, -u * 3f, u * 27f, stroke)
      canvas.drawLine(u * 3f, u * 27f, u * 9f, u * 27f, stroke)
    } else {
      listOf(-1f, 1f).forEach { side ->
        val left = if (side < 0) -u * 9f else u * 2.6f
        val right = if (side < 0) -u * 2.6f else u * 9f
        fill.color = Color.WHITE
        canvas.drawOval(oval(left, u * 22f, right, u * 31f), fill)
        fill.color = EYE
        canvas.drawOval(oval(left + u * 1.2f, u * 23f, right - u * 1.2f, u * 30.4f), fill)
        fill.color = EYE_DARK
        val pupilX = (left + right) / 2f
        rrect(canvas, pupilX - u * 1f, u * 24f, pupilX + u * 1f, u * 29.6f, u * 1f)
        fill.color = Color.WHITE
        canvas.drawCircle(left + u * 2.2f, u * 25f, u * 0.9f, fill)
      }
    }

    // Red bindi.
    fill.color = BINDI
    canvas.drawCircle(0f, u * 19f, u * 1.8f, fill)

    // Blush.
    fill.color = 0x66F0556A
    canvas.drawOval(oval(-u * 12f, u * 30f, -u * 6f, u * 34f), fill)
    canvas.drawOval(oval(u * 6f, u * 30f, u * 12f, u * 34f), fill)

    // Mouth: a smirk, open a little while she speaks.
    val mouthOpen = frame.mouth.coerceIn(0f, 1f)
    if (mouthOpen > 0.05f) {
      fill.color = MOUTH
      canvas.drawOval(oval(-u * 2.4f, u * 34f, u * 2.4f, u * (34.5f + 3f * mouthOpen)), fill)
    } else {
      stroke.color = MOUTH
      stroke.strokeWidth = u * 1f
      stroke.strokeCap = Paint.Cap.ROUND
      canvas.drawArc(oval(-u * 3f, u * 32f, u * 3f, u * 37f), 20f, 120f, false, stroke)
    }
  }

  private fun drawHair(canvas: Canvas, u: Float) {
    // Long back hair.
    fill.color = HAIR
    canvas.drawOval(oval(-u * 18f, u * 2f, u * 18f, u * 48f), fill)
    rrect(canvas, -u * 18f, u * 26f, -u * 11f, u * 74f, u * 4f)
    rrect(canvas, u * 11f, u * 26f, u * 18f, u * 74f, u * 4f)

    // Top and a centre part.
    path.reset()
    path.moveTo(-u * 16f, u * 26f)
    path.quadTo(-u * 17f, u * 2f, 0f, u * 1f)
    path.quadTo(u * 17f, u * 2f, u * 16f, u * 26f)
    path.quadTo(u * 13f, u * 14f, u * 4f, u * 10f)
    path.quadTo(0f, u * 14f, -u * 4f, u * 10f)
    path.quadTo(-u * 13f, u * 14f, -u * 16f, u * 26f)
    path.close()
    canvas.drawPath(path, fill)

    // Shine.
    fill.color = HAIR_LIGHT
    path.reset()
    path.moveTo(-u * 10f, u * 7f)
    path.quadTo(0f, u * 3f, u * 10f, u * 7f)
    path.quadTo(0f, u * 7f, -u * 10f, u * 9f)
    path.close()
    canvas.drawPath(path, fill)

    // Gold hairpin on one side.
    stroke.color = TRIM
    stroke.strokeWidth = u * 1.6f
    stroke.strokeCap = Paint.Cap.ROUND
    canvas.drawLine(u * 10f, u * 12f, u * 15f, u * 17f, stroke)
  }

  private const val TWO_PI = (Math.PI * 2).toFloat()
}
