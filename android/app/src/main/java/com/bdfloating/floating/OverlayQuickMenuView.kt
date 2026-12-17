package com.bdfloating.floating

import android.content.Context
import android.graphics.Typeface
import android.graphics.drawable.GradientDrawable
import android.util.TypedValue
import android.view.Gravity
import android.view.MotionEvent
import android.widget.LinearLayout
import android.widget.TextView

/**
 * Small long-press menu shown next to the bubble:
 * New chat, Speak last reply, Stop, Settings.
 */
class OverlayQuickMenuView(
  context: Context,
  palette: FloatingAssistantPalette,
  private val callbacks: Callbacks,
) : LinearLayout(context) {

  interface Callbacks {
    fun onQuickNewChat()
    fun onSpeakLast()
    fun onStop()
    fun onSettings()
    fun onDismiss()
  }

  private var palette: FloatingAssistantPalette = palette
  private val titleView: TextView
  private val actionButtons = ArrayList<Pair<TextView, Int>>()

  init {
    orientation = VERTICAL
    setPadding(dp(10), dp(10), dp(10), dp(10))
    elevation = dp(12).toFloat()
    setOnTouchListener { _, event ->
      if (event.actionMasked == MotionEvent.ACTION_OUTSIDE) {
        callbacks.onDismiss()
        true
      } else {
        false
      }
    }

    titleView = TextView(context).apply {
      text = "Quick actions"
      setTextSize(TypedValue.COMPLEX_UNIT_SP, 11f)
      setTypeface(typeface, Typeface.BOLD)
      setPadding(dp(8), dp(2), dp(8), dp(6))
    }
    addView(
      titleView,
      LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.WRAP_CONTENT),
    )

    addRow(context, "New chat", ROW_PRIMARY) { callbacks.onQuickNewChat() }
    addRow(context, "Speak last reply", ROW_PRIMARY) { callbacks.onSpeakLast() }
    addRow(context, "Stop", ROW_ERROR) { callbacks.onStop() }
    addRow(context, "Settings", ROW_TEXT) { callbacks.onSettings() }

    applyPalette(palette)
  }

  private fun dp(value: Int): Int =
    TypedValue.applyDimension(
      TypedValue.COMPLEX_UNIT_DIP,
      value.toFloat(),
      resources.displayMetrics,
    ).toInt()

  private fun rounded(radiusPx: Int, fillColor: Int, strokeColor: Int): GradientDrawable =
    GradientDrawable().apply {
      shape = GradientDrawable.RECTANGLE
      cornerRadius = radiusPx.toFloat()
      setColor(fillColor)
      setStroke(dp(1), strokeColor)
    }

  private fun addRow(context: Context, label: String, colorRole: Int, action: () -> Unit) {
    val row = TextView(context).apply {
      text = label
      textSize = 14f
      setTypeface(typeface, Typeface.BOLD)
      gravity = Gravity.CENTER_VERTICAL
      isClickable = true
      isFocusable = true
      setPadding(dp(14), dp(10), dp(14), dp(10))
      setLineSpacing(0f, 1.1f)
      minimumHeight = dp(42)
      setOnClickListener {
        action()
      }
    }
    row.background = GradientDrawable().apply {
      shape = GradientDrawable.RECTANGLE
      cornerRadius = dp(10).toFloat()
      setColor(android.graphics.Color.TRANSPARENT)
    }
    val params = LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.WRAP_CONTENT).apply {
      topMargin = dp(2)
    }
    actionButtons.add(row to colorRole)
    addView(row, params)
  }

  fun applyPalette(newPalette: FloatingAssistantPalette) {
    palette = newPalette
    background = rounded(dp(16), palette.surface, palette.border)
    titleView.setTextColor(palette.textMuted)
    actionButtons.forEach { (row, role) ->
      val color = when (role) {
        ROW_PRIMARY -> palette.primary
        ROW_ERROR -> palette.error
        else -> palette.text
      }
      row.setTextColor(color)
    }
  }

  companion object {
    private const val ROW_PRIMARY = 1
    private const val ROW_ERROR = 2
    private const val ROW_TEXT = 3
  }
}
