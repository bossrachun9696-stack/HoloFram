# HoloFram — QR Memory Gallery (Infinite 3D Spatial Photo & Video Album)

เปลี่ยนกรอบรูปธรรมดาให้เป็นแกลเลอรีความทรงจำ 3 มิติส่วนตัวแบบ Multi-User ด้วย HTML/CSS/JS, Tailwind CSS และ Supabase

## โครงสร้างไฟล์
- `schema.sql` — สคริปต์สร้างตาราง `profiles`, `media`, Storage Bucket `memories`, Trigger สร้างโปรไฟล์อัตโนมัติ และ Row Level Security (RLS)
- `index.html` — หน้าเข้าสู่ระบบและสมัครสมาชิก (AI Dark Mode + Glassmorphism)
- `admin.html` — หน้าจัดการหลังบ้าน: แต่งโปรไฟล์, เปลี่ยนสีนีออน, อัปโหลดรูป/วิดีโอหลายไฟล์พร้อมกัน (Bulk Upload), และตัวสร้างการ์ด QR Code พร้อมปริ้นความละเอียดสูง (PNG 1200×1600)
- `gallery.html` — หน้าแกลเลอรีสาธารณะ (`gallery.html?u={username}`) ไม่ต้องล็อกอิน พร้อม **Infinite 3D Spatial Canvas** ลากปัด 4 ทิศทาง + แรงเฉื่อย 60fps + Depth Parallax + Lightbox เต็มจอ (มีโหมด Demo ของ "บอส" ให้ทดลองเล่นได้ทันที)

## วิธีเชื่อมต่อ Supabase
1. เปิด **Supabase Dashboard → SQL Editor** แล้วคัดลอกเนื้อหาใน `schema.sql` ไปรันทั้งหมด
2. ไปที่ **Project Settings → API** คัดลอก `Project URL` และ `anon public key`
3. นำไปวางแทนที่ `YOUR_SUPABASE_URL` และ `YOUR_SUPABASE_ANON_KEY` ในไฟล์:
   - `index.html`
   - `admin.html`
   - `gallery.html`
