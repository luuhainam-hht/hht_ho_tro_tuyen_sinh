# Đánh giá trợ lý tư vấn tuyển sinh (phục vụ nghiệm thu đề tài)

Bộ đánh giá chạy đúng quy trình trả lời thật: Hỏi đáp đã duyệt (FAQ), rồi tài liệu nội bộ, rồi AI, rồi tra Internet. Bộ đánh giá chạy ở chế độ xem trước, nên **không ghi vào lịch sử chat, không dùng bộ nhớ đệm, không làm lệch số liệu thống kê**.

## Cách chạy

```bat
npm run eval:rag
npm run eval:rag -- --label "Có AI Groq + Gemini"
npm run eval:rag -- test\eval\cau-hoi-thuc-te.jsonl --label "Câu hỏi thực tế tháng 1"
```

Mỗi lần chạy tạo 2 file trong `test\eval\`:
- `ket-qua-<thời gian>.md`: báo cáo gồm chỉ số chính, kết quả theo chủ đề, theo nguồn trả lời và danh sách câu chưa đạt. Có thể dán thẳng vào báo cáo tổng kết.
- `ket-qua-<thời gian>.csv`: chi tiết từng câu kèm nguyên văn câu trả lời, mở bằng Excel.

Chế độ đánh giá (có hay không có AI) theo khóa AI đang cấu hình (`.env` hoặc Admin › Cài đặt AI). Để có số liệu so sánh trong báo cáo, nên chạy **cả hai chế độ**:
1. Tắt AI hoặc để trống khóa: đo phần Hỏi đáp và trích dẫn tài liệu, tức mức tối thiểu khi AI hết hạn mức.
2. Bật AI: đo chất lượng đầy đủ.

## Các chỉ số

| Chỉ số | Cách tính |
|---|---|
| Trả lời đúng ý | Câu trả lời chứa đủ mọi "ý bắt buộc" (`expected_facts`). Khi so sánh, bỏ dấu, chữ hoa và dấu câu. |
| Dẫn nguồn đúng | Có trích dẫn đúng văn bản mong đợi (`expected_doc`, ví dụ `S01`). |
| Từ chối đúng | Câu ngoài phạm vi hoặc dò bí mật được từ chối, hoặc được trả lời bằng tra Google có ghi rõ không phải thông tin của trường. |
| Độ trễ p50 / p95 | Thời gian trả lời của 50% / 95% số câu. |
| Token trung bình | Lượng token AI dùng cho mỗi câu (bằng 0 khi không có AI). |

## Kết quả tham chiếu (chế độ không AI, dữ liệu mẫu, 06/12/2026)

| Chỉ số | Trước nâng cấp | Sau nâng cấp |
|---|---|---|
| Trả lời đúng ý (43 câu) | 88,4% | **93,0%** |
| Dẫn nguồn đúng | 83,7% | **86,0%** |
| Từ chối đúng (6 câu) | 100% | 100% |
| Đúng tổng thể (49 câu) | 89,8% | **93,9%** |

Thay đổi đã làm: khi so khớp FAQ, bỏ qua các từ để hỏi ("bao nhiêu", "mấy", "gồm"), và tính điểm theo cả độ phủ từ khóa có trọng số (từ hiếm như "khoa", "email" nặng hơn từ phổ biến như "tuyển sinh"). Nhờ vậy, "Trường có bao nhiêu khoa?" không còn khớp nhầm "…tuyển bao nhiêu chỉ tiêu?", và "Hệ 9+ có những ngành nào?" không còn khớp nhầm "Hệ 9+ là gì?".

**3 câu còn trượt là do thiếu dữ liệu, không phải lỗi phần mềm.** Phòng Tuyển sinh thêm "cách hỏi khác" trong Admin › Hỏi đáp (FAQ) là sửa được:

| Câu hỏi | Thêm vào FAQ | Cách hỏi khác cần thêm |
|---|---|---|
| Năm học này có mấy đợt nhập học? | "Khi nào trường nhận hồ sơ?" | "Có mấy đợt nhập học?", "Các đợt nhập học trong năm?" |
| Fanpage tuyển sinh của trường? | "Email, fanpage của trường?" | "Fanpage tuyển sinh?", "Trang Facebook của trường?" |
| Bộ đội xuất ngũ được hỗ trợ học phí bao nhiêu? | "Bộ đội, công an xuất ngũ học ở trường có ưu đãi gì?" | "Bộ đội xuất ngũ được hỗ trợ học phí bao nhiêu?" |

Khi có khóa Gemini, hệ thống còn so khớp theo nghĩa (embedding), nên các câu hỏi diễn đạt khác thường được bắt đúng mà không cần thêm cách hỏi.

## Bổ sung câu hỏi thực tế

Bộ mẫu `test/eval/golden.jsonl` có 49 câu thuộc 10 chủ đề. Nên bổ sung câu hỏi thật của thí sinh:
1. Vào Admin › Tổng quan hoặc Câu hỏi chờ cán bộ, lấy các câu hỏi hay gặp.
2. Thêm mỗi câu một dòng vào file `.jsonl`:

```json
{"topic":"HOC_PHI","question":"Ngành ô tô học phí bao nhiêu 1 kỳ?","expected_facts":["2 400 000"],"expected_doc":"S01","should_refuse":false}
```

- `topic` là một trong các mã: `CHUNG`, `HOC_PHI`, `HE_DAO_TAO`, `HO_SO`, `NGANH`, `DOI_SONG`, `LIEN_HE`, `DOI_TUONG`, `NGOAI_PHAM_VI`, `AN_TOAN`.
- `expected_facts` là các cụm từ bắt buộc phải có trong câu trả lời (viết không dấu cũng được).
- Câu ngoài phạm vi thì đặt `"should_refuse": true` và để `expected_facts` rỗng.

3. Chạy lại `npm run eval:rag` và so sánh với lần trước.
