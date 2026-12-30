# Truyện Nói

Web nghe truyện audio: lấy truyện từ các trang khác (hoặc từ file TXT/EPUB/HTML) rồi đọc bằng giọng Edge TTS / giọng của trình duyệt, có highlight chữ, tự chuyển chương, điều khiển từ màn hình khoá và dịch AI cho truyện tiếng Trung.

## Truyện của tôi (Google Docs)

Trang chủ có mục **Truyện của tôi**, đọc thẳng từ Google Docs nên chương mới viết thêm sẽ có ngay khi mở lại. Đang nghe thì bấm **Cập nhật chương** để tải lại tài liệu mà không cần tải lại trang (giữ nguyên chương đang nghe); khi nghe hết chương cuối, app cũng tự kiểm tra chương mới và đọc tiếp. Danh sách nằm trong `src/myStories.js`. Muốn thêm truyện:

1. Trong Google Docs: **Chia sẻ** → "Bất kỳ ai có đường liên kết" → **Người xem**.
2. Thêm `{ id, title, description }` vào `src/myStories.js`, với `id` là đoạn giữa `docs.google.com/document/d/` và `/edit` trong link.

Chương được tách theo các dòng tiêu đề dạng `CHƯƠNG 1: ...` (dòng "Quyển ..." được bỏ qua); tài liệu không có tiêu đề chương được đọc như một chương.

### Thư mục Google Drive (mỗi chương một tệp)

Nếu mỗi chương là một Google Docs riêng trong cùng một thư mục: mở quyền thư mục "Bất kỳ ai có đường liên kết" → **Người xem**, rồi thêm `{ folderId, title, description }` vào `src/myStories.js` (`folderId` là đoạn sau `drive.google.com/drive/folders/`). Chương được xếp theo số trong tên tệp (`Chương 01: ...`); chỉ các tệp Google Docs được tính. Viết thêm một tệp chương mới vào thư mục là web tự thấy: khi mở truyện, mỗi 3 phút khi đang mở trang, khi quay lại tab, khi nghe hết chương cuối, hoặc khi bấm **Cập nhật chương**. Nội dung từng chương chỉ tải khi nghe tới, và sửa nội dung chương cũ thì có hiệu lực khi mở lại truyện hoặc tải lại trang.

Trong mỗi tệp chương, web chỉ lấy phần truyện:

- Từ dòng `Bảng lưu neo` trở đi (ghi chú của tác giả) và dòng `Độ dài: ~4.000 chữ` bị bỏ, không hiện và không đọc.
- Tệp có nhiều thẻ thì thẻ đứng đầu được đọc; các thẻ sau mở bằng tiêu đề của cùng chương đó (bản cũ) bị bỏ.
- Tên chương lấy theo tên tệp; mở chương ra thấy tiêu đề trong tài liệu là một tên khác thì hiện theo tài liệu.
- Dấu ngắt cảnh (`* * *`, `***`, đường kẻ ngang) vẫn hiện khi đọc nhưng giọng đọc bỏ qua.

## Lấy truyện từ trang khác

- **Tìm truyện** theo tên truyện hoặc tác giả trên TruyệnFull (đổi tên miền trong "Cài đặt nguồn & proxy").
- **Dán link trang truyện** (trang có mục lục): app tải toàn bộ danh sách chương (kể cả nhiều trang mục lục), nội dung từng chương chỉ được tải khi cần và tải trước chương kế tiếp. Trang chỉ hiện vài chương nhưng link có dạng `/chuong-N` thì app tự dựng đủ mục lục.
- **Dán link một chương** bất kỳ: app tìm phần nội dung chính và lần theo nút "Chương sau" để đọc nối tiếp.
- **Tủ truyện**: truyện đã mở và chương đang nghe được lưu trong trình duyệt để nghe tiếp.

Bộ phân tích nằm trong `src/sources/`: có bộ chuyên cho giao diện TruyệnFull và bộ tổng quát (heuristic) cho các trang khác. Muốn hỗ trợ thêm một trang, thêm một adapter vào `src/sources/parsers.js`.

## Proxy CORS

Trình duyệt không cho đọc HTML trang khác trực tiếp, nên app gọi qua proxy:

1. `/api/proxy` của chính app (file `api/proxy.js`) — tự có khi chạy `npm start`, `npm run serve` hoặc deploy lên Vercel.
2. Proxy riêng do bạn nhập trong phần cài đặt (ví dụ một Cloudflare Worker).
3. Các proxy công cộng (allorigins, corsproxy.io, codetabs) — không ổn định, chỉ là phương án dự phòng.

## Giọng đọc Edge TTS và dịch

- `api/tts.py` và `api/translate.py` là hàm Python chạy trên Vercel (thư viện `edge-tts` ghi trong `requirements.txt`). Từ 10/2026 Microsoft chỉ nhận `edge-tts` >= 7.3.0, bản cũ bị lỗi 403.
- Dịch bằng Groq cần đặt biến môi trường `GROQ_API_KEY` trong Vercel (Settings → Environment Variables). Không có key thì dùng Google Translate.
- Khi app không có các hàm này (chạy `npm start` hoặc host tĩnh), app dùng server dự phòng trên Hugging Face.

## Chạy

```bash
npm install
npm start                        # dev, có sẵn /api/proxy
npm run build && npm run serve   # tự host bản build + proxy (PORT mặc định 3000)
npm test                         # test bộ phân tích
```

Lưu ý: nhiều trang truyện có chống bot (Cloudflare) hoặc tải nội dung bằng JavaScript; các trang đó có thể không lấy được qua proxy. Hãy tôn trọng điều khoản và bản quyền của trang nguồn.
