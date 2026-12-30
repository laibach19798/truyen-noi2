import { parseDriveFolder, docExportUrl, shownChapterTitle } from './gdocs';

const entry = (id, title, type = 'document') =>
  `<div class="flip-entry" id="entry-${id}"><div class="flip-entry-info"><a href="#"><div class="flip-entry-list-icon"><img src="https://drive-thirdparty.googleusercontent.com/16/type/application/vnd.google-apps.${type}" alt=""/></div><div class="flip-entry-title">${title}</div></a></div></div>`;

test('liệt kê thư mục: chỉ lấy Google Docs, xếp theo số chương, chuẩn hoá tiêu đề', () => {
  const html = '<html><body>' + [
    entry('bbb', 'Chương 10: Vết Bầm'),
    entry('ccc', 'Ghi chú', 'spreadsheet'),
    entry('aaa', 'Chương 02: Tro Lạnh'),
    entry('ddd', 'Dàn ý'),
    entry('eee', 'Chương 01: Mực Tro'),
  ].join('') + '</body></html>';
  expect(parseDriveFolder(html)).toEqual([
    { title: 'Chương 1: Mực Tro', url: docExportUrl('eee') },
    { title: 'Chương 2: Tro Lạnh', url: docExportUrl('aaa') },
    { title: 'Chương 10: Vết Bầm', url: docExportUrl('bbb') },
  ]);
});

test('bỏ tài liệu không phải chương và hậu tố tên truyện', () => {
  const html = '<html><head><title>Truyện: Mùa Hạ Không Trở Lại</title></head><body>' + [
    entry('s1', 'Story Bible &amp; Hồ Sơ Nhân Vật - Mùa Hạ Không Trở Lại'),
    entry('c2', 'Chương 2: Mưa Phùn - Mùa Hạ Không Trở Lại'),
    entry('c1', 'Chương 1: Tiếng Còi Tan Ca - Mùa Hạ Không Trở Lại'),
    entry('r1', 'Lộ Trình 100 Chương &amp; Bảng Lưu Neo'),
  ].join('') + '</body></html>';
  expect(parseDriveFolder(html)).toEqual([
    { title: 'Chương 1: Tiếng Còi Tan Ca', url: docExportUrl('c1') },
    { title: 'Chương 2: Mưa Phùn', url: docExportUrl('c2') },
  ]);
});

test('một chương: bỏ hậu tố trùng tên thư mục, giữ gạch ngang trong tên chương', () => {
  const html = '<html><head><title>Mùa Hạ Không Trở Lại</title></head><body>'
    + entry('c1', 'Chương 1: Tiếng Còi - Mùa Hạ Không Trở Lại')
    + entry('c9', 'Chương 9: Bắc - Nam') + '</body></html>';
  expect(parseDriveFolder(html)).toEqual([
    { title: 'Chương 1: Tiếng Còi', url: docExportUrl('c1') },
    { title: 'Chương 9: Bắc - Nam', url: docExportUrl('c9') },
  ]);
});

test('thư mục chỉ có tài liệu không đánh số thì vẫn liệt kê', () => {
  const html = '<html><body>' + entry('a', 'Mở đầu') + entry('b', 'Kết') + '</body></html>';
  expect(parseDriveFolder(html).map((c) => c.title)).toEqual(['Mở đầu', 'Kết']);
});

test('thư mục không có tài liệu', () => {
  expect(parseDriveFolder('<html><body></body></html>')).toEqual([]);
});

test('tên chương để hiện: theo tên tệp, trừ khi tài liệu ghi một tên khác hẳn', () => {
  expect(shownChapterTitle('Chương 1: Đĩa Cân Lệch', 'Chương 1: Chí bảo xuất thế')).toBe('Chương 1: Chí bảo xuất thế');
  // Chỉ khác chữ hoa, dấu câu, phần đuôi: giữ tên tệp.
  expect(shownChapterTitle('Chương 2: Bàn làm việc', 'Chương 2: BÀN LÀM VIỆC.')).toBe('Chương 2: Bàn làm việc');
  expect(shownChapterTitle('Chương 2: Mưa Phùn', 'Chương 2: Mưa Phùn - Mùa Hạ Không Trở Lại')).toBe('Chương 2: Mưa Phùn');
  // Tài liệu không ghi tên chương, hoặc ghi nhầm số: giữ tên tệp.
  expect(shownChapterTitle('Chương 3: Tro Lạnh', 'Chương 3')).toBe('Chương 3: Tro Lạnh');
  expect(shownChapterTitle('Chương 3: Tro Lạnh', 'Chương 2: Mực Tro')).toBe('Chương 3: Tro Lạnh');
  expect(shownChapterTitle('Chương 3: Tro Lạnh', '')).toBe('Chương 3: Tro Lạnh');
});
