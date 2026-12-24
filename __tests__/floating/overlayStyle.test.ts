import {
  DEFAULT_OVERLAY_STYLE,
  EDGE_HANDLE_HEIGHT_DEFAULT_DP,
  EDGE_HANDLE_HEIGHT_MAX_DP,
  EDGE_HANDLE_HEIGHT_MIN_DP,
  EDGE_HANDLE_OPACITY_DEFAULT,
  EDGE_HANDLE_OPACITY_MAX,
  EDGE_HANDLE_OPACITY_MIN,
  OVERLAY_STYLE_OPTIONS,
  formatEdgeHandleHeight,
  formatEdgeHandleOpacity,
  normalizeOverlayStyle,
  overlayStyleLabel,
  parseOverlayStyle,
  serializeOverlayStyle,
} from '../../src/floating/overlayStyle';

describe('three overlay styles', () => {
  test('offers bubble, right edge handle and character assistant', () => {
    expect(OVERLAY_STYLE_OPTIONS.map(option => option.mode)).toEqual([
      'bubble',
      'edge_handle',
      'character',
    ]);
    expect(overlayStyleLabel('edge_handle')).toBe('Right edge handle');
    expect(overlayStyleLabel('character')).toBe('Character assistant');
  });

  test('saves and restores the chosen style', () => {
    const saved = serializeOverlayStyle({
      mode: 'edge_handle',
      sizeDp: 68,
      opacity: 0.8,
      edgeHeightDp: 160,
      edgeOpacity: 0.4,
    });
    expect(parseOverlayStyle(saved)).toEqual({
      mode: 'edge_handle',
      sizeDp: 68,
      opacity: 0.8,
      edgeHeightDp: 160,
      edgeOpacity: 0.4,
    });
    expect(parseOverlayStyle(null)).toEqual(DEFAULT_OVERLAY_STYLE);
    expect(parseOverlayStyle('{broken')).toEqual(DEFAULT_OVERLAY_STYLE);
    expect(parseOverlayStyle('[]')).toEqual(DEFAULT_OVERLAY_STYLE);
  });

  test('a fresh install starts with the Rem character assistant', () => {
    expect(DEFAULT_OVERLAY_STYLE.mode).toBe('character');
    expect(parseOverlayStyle(null).mode).toBe('character');
    expect(normalizeOverlayStyle({ mode: 'character' }).mode).toBe('character');
    // A saved style from an older build still wins.
    expect(parseOverlayStyle('{"mode":"bubble"}').mode).toBe('bubble');
  });

  test('an unknown mode falls back to the default style', () => {
    expect(normalizeOverlayStyle({ mode: 'giant' as never }).mode).toBe(
      DEFAULT_OVERLAY_STYLE.mode,
    );
  });

  test('keeps the bubble size and opacity limits', () => {
    expect(normalizeOverlayStyle({ sizeDp: 10 }).sizeDp).toBe(44);
    expect(normalizeOverlayStyle({ sizeDp: 200 }).sizeDp).toBe(76);
    expect(normalizeOverlayStyle({ opacity: 0.1 }).opacity).toBe(0.4);
    expect(normalizeOverlayStyle({ opacity: 5 }).opacity).toBe(1);
  });

  test('keeps the edge handle height and opacity limits', () => {
    expect(normalizeOverlayStyle({ edgeHeightDp: 20 }).edgeHeightDp).toBe(
      EDGE_HANDLE_HEIGHT_MIN_DP,
    );
    expect(normalizeOverlayStyle({ edgeHeightDp: 900 }).edgeHeightDp).toBe(
      EDGE_HANDLE_HEIGHT_MAX_DP,
    );
    expect(normalizeOverlayStyle({ edgeOpacity: 0.05 }).edgeOpacity).toBe(
      EDGE_HANDLE_OPACITY_MIN,
    );
    expect(normalizeOverlayStyle({ edgeOpacity: 3 }).edgeOpacity).toBe(
      EDGE_HANDLE_OPACITY_MAX,
    );
    expect(normalizeOverlayStyle({}).edgeHeightDp).toBe(
      EDGE_HANDLE_HEIGHT_DEFAULT_DP,
    );
    expect(normalizeOverlayStyle({}).edgeOpacity).toBe(
      EDGE_HANDLE_OPACITY_DEFAULT,
    );
  });

  test('formats the edge handle labels', () => {
    expect(formatEdgeHandleHeight(132.4)).toBe('132 dp');
    expect(formatEdgeHandleHeight(5)).toBe('72 dp');
    expect(formatEdgeHandleOpacity(0.603)).toBe('60%');
  });
});
