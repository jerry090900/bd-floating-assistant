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
 * Small menu shown next to the bubble on a double tap:
 * New chat, Speak last reply, Switch provider, Hide bubble, Stop, Settings.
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
    fun onCycleModel()
    fun onHideBubble()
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
    addRow(context, "Switch provider", ROW_TEXT) { callbacks.onCycleModel() }
    addRow(context, "Hide bubble", ROW_TEXT) { callbacks.onHideBubble() }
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

  private fun addRow(context: Context, label: String, kind: Int, onClick: () -> Unit) {
    val row = TextView(context).apply {
      text = label
      gravity = Gravity.CENTER_VERTICAL
      setTextSize(TypedValue.COMPLEX_UNIT_SP, 14f)
      setTypeface(typeface, if (kind == ROW_TEXT) Typeface.NORMAL else Typeface.BOLD)
      setPadding(dp(10), dp(10), dp(10), dp(10))
      minHeight = dp(44)
      isClickable = true
      isFocusable = true
      setOnClickListener { onClick() }
    }
    actionButtons.add(row to kind)
    addView(
      row,
      LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.WRAP_CONTENT).apply {
        topMargin = dp(2)
      },
    )
  }

  fun applyPalette(newPalette: FloatingAssistantPalette) {
    palette = newPalette
    setBackground(rounded(dp(14), palette.surface, palette.border))
    titleView.setTextColor(palette.textMuted)
    actionButtons.forEach { (row, kind) ->
      row.background = rounded(dp(10), palette.surfaceLight, palette.borderLight)
      row.setTextColor(
        when (kind) {
          ROW_PRIMARY -> palette.primary
          ROW_ERROR -> palette.error
          else -> palette.text
        },
      )
    }
  }

  private companion object {
    const val ROW_TEXT = 0
    const val ROW_ERROR = 1
    const val ROW_PRIMARY = 2
  }
}
