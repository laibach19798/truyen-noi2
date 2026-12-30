// Truyện của tôi: hiện ở trang chủ. Hai kiểu khai báo:
//  - Thư mục Google Drive, mỗi chương là một Google Docs: { folderId, title, description }.
//    folderId là đoạn sau drive.google.com/drive/folders/ trong link. Viết thêm tệp chương mới vào thư mục là web tự thấy.
//  - Một Google Docs chứa nhiều chương: { id, title, description }.
//    id là đoạn giữa docs.google.com/document/d/ và /edit trong link.
// Thư mục / tài liệu phải mở quyền "Bất kỳ ai có đường liên kết đều xem được".
// Trong thư mục, chỉ tệp tên "Chương N: ..." được đưa lên web; dàn ý, hồ sơ nhân vật... bị bỏ qua.
// Tên chương lấy theo tên tệp (mở ra thấy tài liệu ghi tên khác thì theo tài liệu).
// "Bảng lưu neo" ở cuối chương và các bản cũ để ở thẻ khác không lên web.
const MY_STORIES = [
  {
    folderId: '1RG0VaKDApKgUY5oPHPb4NwAoxIOCKk_G',
    title: 'Tẫn Mệnh Giản',
    description: 'Truyện sáng tác — cập nhật từ Google Drive',
  },
  {
    folderId: '140bVObAjxdX4XTQeWfgYXd3gKUDL3RQw',
    title: 'Mùa Đông Ở Tầng Ba Mươi Sáu',
    description: 'Truyện sáng tác — cập nhật từ Google Drive',
  },
  {
    folderId: '1sbSgvpFLjwSe-tmPBdl9ebOrfWtx5Cu9',
    title: 'Mùa Hạ Không Trở Lại Bắc Thăng Long',
    description: 'Truyện sáng tác — cập nhật từ Google Drive',
  },
  {
    folderId: '1PePRog5n-9k_BmTpxdeLa0VDJP5t7Tun',
    title: 'Chúng Sinh Cân',
    description: 'Tiên hiệp — Mệnh Tuyến Khổ Hải',
  },
  {
    folderId: '1VUqn7t-j15dO63A0Zy5gaql7jpVIbt44',
    title: 'Đèn Vàng Cuối Ngõ',
    description: 'Truyện sáng tác — cập nhật từ Google Drive',
  },
];

export default MY_STORIES;
