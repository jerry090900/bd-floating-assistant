import {
  clampPointToSafeArea,
  defaultEdgeGuardArea,
  type EdgeGuardArea,
} from '../../src/floating/edgeGuard';

const area: EdgeGuardArea = {
  width: 1080,
  height: 2400,
  side: 72,
  top: 60,
  bottom: 72,
};

describe('edge guard coordinate clamping', () => {
  test('clamps touches away from the left, right, top and bottom gesture strips', () => {
    expect(clampPointToSafeArea(0, 0, area)).toEqual({ x: 72, y: 60 });
    expect(clampPointToSafeArea(1080, 2400, area)).toEqual({
      x: 1080 - 1 - 72,
      y: 2400 - 1 - 72,
    });
    expect(clampPointToSafeArea(-50, -10, area)).toEqual({ x: 72, y: 60 });
    expect(clampPointToSafeArea(2000, 5000, area)).toEqual({
      x: 1007,
      y: 2327,
    });
  });

  test('keeps points already inside the safe area unchanged', () => {
    expect(clampPointToSafeArea(540, 1200, area)).toEqual({ x: 540, y: 1200 });
  });

  test('never returns a point outside the screen, even with huge strips', () => {
    const tiny: EdgeGuardArea = {
      width: 10,
      height: 10,
      side: 200,
      top: 200,
      bottom: 200,
    };
    const safe = clampPointToSafeArea(0, 0, tiny);
    expect(safe.x).toBeGreaterThanOrEqual(0);
    expect(safe.x).toBeLessThan(10);
    expect(safe.y).toBeGreaterThanOrEqual(0);
    expect(safe.y).toBeLessThan(10);
  });

  test('default area uses 24 dp strips', () => {
    const built = defaultEdgeGuardArea(1080, 2400, 3);
    expect(built).toEqual({
      width: 1080,
      height: 2400,
      side: 72,
      top: 72,
      bottom: 72,
    });
  });
});
