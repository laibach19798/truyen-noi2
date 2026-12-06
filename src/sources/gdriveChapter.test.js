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
