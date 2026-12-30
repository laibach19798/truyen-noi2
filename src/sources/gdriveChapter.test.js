import { loadDriveChapter } from './gdocs';
import { fetchHtml } from './fetcher';

jest.mock('./fetcher', () => ({ fetchHtml: jest.fn() }));

test('chương Drive: bỏ dòng tên truyện đứng trên tiêu đề chương', async () => {
  fetchHtml.mockResolvedValue({ html: '﻿MÙA HẠ KHÔNG TRỞ LẠI\r\n\r\nChương 1: Tiếng còi tan ca\r\n\r\nNắng tháng Sáu.\r\nĐoạn hai.' });
  const ch = await loadDriveChapter('https://docs.google.com/document/d/x/export?format=txt');
  expect(ch.title).toBe('Chương 1: Tiếng còi tan ca');
  expect(ch.content).toBe('Nắng tháng Sáu.\nĐoạn hai.');
});

test('chương Drive không có dòng tiêu đề thì giữ nguyên nội dung', async () => {
  fetchHtml.mockResolvedValue({ html: 'Câu mở đầu.\nCâu thứ hai.' });
  const ch = await loadDriveChapter('https://docs.google.com/document/d/x/export?format=txt');
  expect(ch).toEqual({ title: '', content: 'Câu mở đầu.\nCâu thứ hai.', nextUrl: '' });
});

const URL = 'https://docs.google.com/document/d/x/export?format=txt';
const load = async (text) => { fetchHtml.mockResolvedValue({ html: text }); return (await loadDriveChapter(URL)).content; };

test('chương Drive: bỏ dòng độ dài và Bảng lưu neo ở cuối', async () => {
  expect(await load('Chương 2: Khấc đầu\r\nChó trong trấn sủa.\r\n\r\n* * *\r\n\r\nBây giờ không con nào sủa nữa.\r\n\r\nĐộ dài: ~4.100 chữ\r\nBảng lưu neo, chương 2\r\n1. Nơi chốn: kho tiệm.\r\n'))
    .toBe('Chó trong trấn sủa.\n\n* * *\n\nBây giờ không con nào sủa nữa.');
  expect(await load('Chương 1: A\nHết truyện.\n________________\n### BẢNG LƯU NEO MẠCH TRUYỆN – Chương 1\n1. Ghi chú')).toBe('Hết truyện.');
  // Chữ có dấu tách rời (NFD) vẫn nhận ra.
  expect(await load('Chương 1: A\nHết truyện.\n' + 'Bảng lưu neo, chương 1'.normalize('NFD') + '\nGhi chú')).toBe('Hết truyện.');
});

test('chương Drive nhiều thẻ: chỉ đọc bản đứng đầu, bỏ bản cũ của cùng chương', async () => {
  expect(await load('Chương 1: Chí bảo xuất thế\nBản mới.\nChương 01: Đĩa Cân Lệch\nBản cũ.')).toBe('Bản mới.');
  // Tiêu đề của chương khác thì không phải bản cũ: giữ nguyên.
  expect(await load('Chương 1: A\nMột.\nChương 2: B\nHai.')).toBe('Một.\nChương 2: B\nHai.');
});

test('chương Drive: câu văn nhắc tới các chữ này thì giữ nguyên', async () => {
  const text = 'Hắn lật bảng lưu neo ra xem.\nĐộ dài của thanh kiếm là ba thước.\nHắn đọc lại chương 1: vẫn vậy.';
  expect(await load(`Chương 1: A\n${text}`)).toBe(text);
  // Tệp chỉ có mỗi bảng (chưa viết truyện) thì không cắt thành chương trống.
  expect(await load('Chương 1: A\nBảng lưu neo, chương 1\n1. Ghi chú')).toBe('Bảng lưu neo, chương 1\n1. Ghi chú');
});
