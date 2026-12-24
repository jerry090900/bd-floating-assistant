package com.bdfloating.floating

import android.content.Context
import android.graphics.Typeface
import android.graphics.drawable.GradientDrawable
import android.util.TypedValue
import android.view.Gravity
import android.view.MotionEvent
import android.view.View
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.TextView

/**
 * Compact desktop-style model dropdown for the floating card.
 *
 * It is its own small overlay window under the card header, so the card keeps
 * its size and the input never loses focus. Each row is plain text with a
 * checkmark on the active model. A tap switches the model at once; a tap
 * outside closes the popup.
 */
class OverlayModelMenuView(
  context: Context,
  palette: FloatingAssistantPalette,
  private val callbacks: Callbacks,
) : LinearLayout(context) {

  interface Callbacks {
    fun onModelMenuPick(id: String, label: String)
    fun onModelMenuDismiss()
  }

  private val titleView: TextView
  private val rowContainer: LinearLayout
  private val rows = ArrayList<TextView>()
  private var palette: FloatingAssistantPalette = palette

  init {
    orientation = VERTICAL
    setPadding(dp(8), dp(8), dp(8), dp(8))
    titleView = TextView(context).apply {
      text = "All models"
      setTextSize(TypedValue.COMPLEX_UNIT_SP, 11f)
      setTypeface(typeface, Typeface.BOLD)
      setTextColor(palette.textMuted)
      setPadding(dp(8), dp(4), dp(8), dp(6))
    }
    addView(titleView, LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.WRAP_CONTENT))

    val scroll = ScrollView(context).apply {
      isFillViewport = false
      isVerticalScrollBarEnabled = true
    }
    rowContainer = LinearLayout(context).apply { orientation = VERTICAL }
    scroll.addView(
      rowContainer,
      LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.WRAP_CONTENT),
    )
    addView(
      scroll,
      LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.WRAP_CONTENT).apply {
        topMargin = dp(2)
      },
    )
    setBackground(
      rounded(
        dp(14),
        palette.surface,
        palette.border,
        dp(1),
      ),
    )
    elevation = dp(10).toFloat()
    isClickable = true
    setOnTouchListener { _, event ->
      if (event.action == MotionEvent.ACTION_OUTSIDE) {
        callbacks.onModelMenuDismiss()
        true
      } else {
        false
      }
    }
    applyPalette(palette)
  }

  fun applyPalette(newPalette: FloatingAssistantPalette) {
    palette = newPalette
    titleView.setTextColor(palette.textMuted)
    setBackground(
      rounded(dp(14), palette.surface, palette.border, dp(1)),
    )
    for (row in rows) {
      val active = row.tag == ROW_ACTIVE
      row.setTextColor(if (active) palette.primary else palette.text)
      row.setBackground(
        rounded(
          dp(10),
          if (active) palette.surfaceLight else palette.surface,
          if (active) palette.primary else palette.borderLight,
          if (active) dp(1) else 0,
        ),
      )
    }
  }

  /**
   * Fill the popup with every saved provider model and local `.gguf` model.
   * The row whose label matches [activeLabel] gets the checkmark.
   */
  fun setModels(models: List<Pair<String, String>>, activeLabel: String) {
    rowContainer.removeAllViews()
    rows.clear()
    val cleanActive = activeLabel.trim()
    titleView.text = when {
      models.isEmpty() -> "No models saved yet"
      models.size == 1 -> "1 model"
      else -> "${models.size} models"
    }
    if (models.isEmpty()) {
      val empty = TextView(context).apply {
        text = "Add a provider or a .gguf model in the app."
        setTextSize(TypedValue.COMPLEX_UNIT_SP, 12f)
        setTextColor(palette.textMuted)
        setPadding(dp(8), dp(6), dp(8), dp(8))
      }
      rowContainer.addView(
        empty,
        LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.WRAP_CONTENT),
      )
      return
    }
    for ((id, label) in models) {
      val active = cleanActive.isNotEmpty() && label == cleanActive
      val row = TextView(context).apply {
        text = if (active) "✓ $label" else "  $label"
        setTextSize(TypedValue.COMPLEX_UNIT_SP, 13f)
        setTypeface(typeface, if (active) Typeface.BOLD else Typeface.NORMAL)
        setTextColor(if (active) palette.primary else palette.text)
        maxLines = 1
        gravity = Gravity.CENTER_VERTICAL or Gravity.START
        setPadding(dp(8), dp(8), dp(8), dp(8))
        minHeight = dp(38)
        isClickable = true
        isFocusable = true
        tag = if (active) ROW_ACTIVE else ROW_IDLE
        contentDescription = if (active) {
          "Current model $label"
        } else {
          "Switch to model $label"
        }
        setBackground(
          rounded(
            dp(10),
            if (active) palette.surfaceLight else palette.surface,
            if (active) palette.primary else palette.borderLight,
            if (active) dp(1) else 0,
          ),
        )
        setOnClickListener { callbacks.onModelMenuPick(id, label) }
      }
      rows.add(row)
      rowContainer.addView(
        row,
        LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.WRAP_CONTENT).apply {
          topMargin = dp(2)
        },
      )
    }
    visibility = View.VISIBLE
  }

  private fun rounded(radiusPx: Int, fillColor: Int, strokeColor: Int, strokeWidth: Int = 0): GradientDrawable =
    GradientDrawable().apply {
      shape = GradientDrawable.RECTANGLE
      cornerRadius = radiusPx.toFloat()
      setColor(fillColor)
      if (strokeWidth > 0) {
        setStroke(strokeWidth, strokeColor)
      }
    }

  private fun dp(value: Int): Int =
    TypedValue.applyDimension(
      TypedValue.COMPLEX_UNIT_DIP,
      value.toFloat(),
      resources.displayMetrics,
    ).toInt()

  private companion object {
    const val ROW_ACTIVE = "active"
    const val ROW_IDLE = "idle"
  }
}
