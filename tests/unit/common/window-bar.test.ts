import { hexColor, nextZoom } from '@core/common/window-bar';

it('goes through the sizes, and stops at the ends', () => {
  expect([100, 125, 150].map((p) => nextZoom(p, 1))).toEqual([110, 150, 150]);
  expect([100, 80, 75].map((p) => nextZoom(p, -1))).toEqual([90, 75, 75]);
  // A size from an earlier version, which had other steps
  expect(nextZoom(120, 1)).toBe(125);
  expect(nextZoom(119.99999999999999, -1)).toBe(110);
  expect(nextZoom(300, 1)).toBe(150);
  expect(nextZoom(50, -1)).toBe(75);
});

it('takes only plain colours from a page', () => {
  expect(hexColor('rgb(255, 255, 255)')).toBe('#ffffff');
  expect(hexColor('rgba(10, 15, 13, 1)')).toBe('#0a0f0d');
  for (const other of ['rgba(0, 0, 0, 0)', 'rgb(300, 0, 0)', 'red', '#fff', '', undefined, null, { r: 1 }]) expect(hexColor(other)).toBeNull();
});
