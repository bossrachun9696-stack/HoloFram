# HoloFram — 3D Spatial & Slideshow QR Memory Gallery (PWA)

เปลี่ยนกรอบรูปธรรมดาให้เป็นแกลเลอรีความทรงจำ 3 มิติ & สไลด์โชว์เต็มจอแบบ Multi-User พร้อมติดตั้งเป็นแอปบนมือถือ (PWA), ล็อกอินด้วย DarkChat SSO, เก็บข้อมูลบน Supabase และเก็บไฟล์รูป/วิดีโอ/เพลงคุณภาพต้นฉบับ 100% บน Cloudflare R2

## ฟีเจอร์ครบชุด
- **PWA & App Icon (`manifest.json`, `sw.js`, `icons/`):** ติดตั้งลงหน้าจอมือถือ iOS & Android เปิดใช้งานเต็มจอเหมือน Native App
- **Gallery Studio Settings (`admin.html`):**
  - พื้นหลัง 5 โหมด: ดำสนิท OLED (`#000000`), อวกาศนีออน, สว่างมินิมอล, รูปพื้นหลังเอง และวิดีโอพื้นหลังเอง (+ ปรับ Dim/Blur)
  - รูปทรงการ์ด 7 แบบ: สี่เหลี่ยมโค้ง, วงกลม, หกเหลี่ยม, หัวใจ, เพชร, โพลารอยด์ และผสมอิสระ (Mixed) + กรอบ 3 สไตล์ (นีออน/กระจก/ไร้ขอบ)
  - เพลงประกอบอัลบั้ม (MP3/M4A/WAV บน R2), รหัส PIN ล็อกอัลบั้ม 4–6 หลัก, แท็กหมวดอัลบั้มย่อย, ปักหมุดรูปเด่น, สลับลำดับ, กดหัวใจ & สมุดเยี่ยมอวยพร
  - การ์ด QR พร้อมปริ้นความละเอียดสูง 1200×1600 PNG มีให้เลือก **4 เทมเพลต** (ขาวมินิมอล, ดำหรู OLED, โพลารอยด์, นีออนไซเบอร์) + เปลี่ยนรูปปกการ์ดแยกจากรูปโปรไฟล์ได้
- **Multi-User Hybrid WebAR Welcome (`ar-intro.html` + Auto-Compiler):**
  - เปิดประสบการณ์ WebAR โฮโลแกรมทะลุฉากเขียว (Green Screen / Dark Blue / Hologram GLSL Shader) บนมือถือ iOS & Android
  - มีวิดีโอต้อนรับส่วนกลางบน Cloudflare R2 ให้ผู้ใช้ HoloFram ทุกคนใช้ได้ฟรีทันที และรองรับอัปโหลดวิดีโอ AR ส่วนตัวแยกแต่ละคนได้
  - มี **1-Click In-Browser `targets.mind` Auto-Compiler** ใน `admin.html` แปลงการ์ด QR เต็มใบเป็นไฟล์ 3D Image Tracking แล้วอัปขึ้น R2 อัตโนมัติ (พร้อมโหมดโฮโลแกรมลอยกลางจอทันทีสำหรับคนที่เปิดลิงก์จากแชทโดยไม่มีกรอบรูปตรงหน้า)
- **Public Gallery (`gallery.html`):** สลับได้ 3 มุมมอง (`🌌 3D อวกาศเลื่อนไหล` / `🎞️ รูปสไลด์เต็มจอ Auto-Play` / `⊞ ตาราง`) + แท็กคนในรูป + โหมดกรอบรูปดิจิทัลตั้งโต๊ะ (Kiosk Mode + Screen Wake Lock)

## ลิงก์ใช้งานจริง
- หน้าเข้าสู่ระบบ & ติดตั้งแอป: https://bossrachun9696-stack.github.io/HoloFram/
- หน้า Admin Studio (Demo): https://bossrachun9696-stack.github.io/HoloFram/admin.html?demo=1
- หน้า WebAR โฮโลแกรมต้อนรับ (ทดสอบทันที): https://bossrachun9696-stack.github.io/HoloFram/ar-intro.html?mode=instant
- หน้าแกลเลอรี 3D & สไลด์โชว์: https://bossrachun9696-stack.github.io/HoloFram/gallery.html
- Cloudflare Worker API: https://holofram-api.bossrachun96.workers.dev
- Cloudflare R2 Public URL: https://pub-8f692663e1e741c7ba03abc30beada8b.r2.dev
