import { keepView, startView, type View } from '@/components/inventory/products/view';

const chosen: View = { show: 'soon', search: 'amox', category: 3, newestFirst: true, page: 4 };

it('keeps what was chosen in the product list, for the one who chose it', () => {
  expect(startView(1, 'a')).toEqual({ show: null, search: '', category: null, newestFirst: false, page: 1 });
  keepView(1, 'a', chosen);
  expect(startView(1, 'b')).toEqual(chosen);
  expect(startView(2, 'b').show).toBeNull();
});

it('begins with the filter another screen asked for, but is as it was when somebody comes back', () => {
  keepView(1, 'a', chosen);
  expect(startView(1, 'b', 'sold-out')).toEqual({ show: 'sold-out', search: '', category: null, newestFirst: false, page: 1 });
  expect(startView(1, 'a', 'sold-out')).toEqual(chosen);
  expect(startView(1, 'b', 'nonsense')).toEqual(chosen);
});
