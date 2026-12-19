# Inventory Management — เว็บใหม่

เว็บ static สำหรับ GitHub Pages ใช้ Supabase Auth, Postgres RPC และ Storage โดยแยกจากระบบ PHP เดิม ไม่ได้เชื่อมต่อหรือเปลี่ยนข้อมูล Production

## ฟังก์ชันที่เตรียมไว้

- เข้าสู่ระบบและกู้คืนรหัสผ่านผ่าน Supabase Auth
- Dashboard, ค้นหา/เพิ่ม/แก้ไข/ย้ายสินค้าและหมวดหมู่ไปถังขยะ
- รับเข้า/เบิกออกหลายรายการในเอกสารเดียว พร้อมไฟล์แนบและประวัติ Stock
- คำขอสั่งซื้อ: สร้าง, อนุมัติ/ปฏิเสธ, บันทึกการสั่งซื้อ และรับเข้าคลัง
- หน้าผู้ใช้สำหรับ Admin: เชิญ, เปลี่ยนสิทธิ์ และปิดใช้งาน
- ถังขยะสำหรับกู้คืนรายการ โดยตรวจสอบยอด Stock ก่อนกู้คืนเอกสาร

รายการแก้ไขฐานข้อมูลถูกออกแบบให้ทำผ่าน RPC ที่ตรวจสิทธิ์และทำงานใน transaction ส่วนรหัสผ่าน Auth และการเชิญผู้ใช้อยู่ใน Supabase Auth/Edge Function

## Preview ในเครื่อง

สร้างไฟล์ตั้งค่าที่ไม่ถูกส่งขึ้น GitHub ด้วย PowerShell จากโฟลเดอร์โปรเจกต์:

```powershell
Copy-Item 'assets\js\config.example.js' 'assets\js\config.js'
```

จากนั้นแก้เฉพาะค่า Supabase project URL และ public anon/publishable key ใน `assets/js/config.js` แล้วเปิด PowerShell:

```powershell
& 'C:\xampp\php\php.exe' -S 127.0.0.1:5500 -t 'C:\Users\Default\Desktop\inventory_rebuild'
```

เปิด `http://127.0.0.1:5500` ห้ามใส่ `service_role` หรือ key ที่ขึ้นต้น `sb_secret_` ในไฟล์เว็บหรือ GitHub

## สถานะ Supabase และการตั้งค่า Auth

โปรเจกต์ทดสอบ `Inventory Rebuild Test` ติดตั้ง migrations 000–002 แล้ว มีบัญชี Admin ที่เข้าสู่ระบบได้ และนำเข้าแค็ตตาล็อก 602 รายการใน 21 หมวดหมู่จาก `All Stock (New).xlsx` แล้ว ห้ามรัน migrations ซ้ำในโปรเจกต์นี้ และห้ามนำขั้นตอนทดสอบไปใช้กับ Production โดยไม่ตรวจสอบก่อน

ไฟล์ Excel มีข้อมูลแค็ตตาล็อก แต่ไม่มีจำนวนคงเหลือ หน่วยนับ หรือระดับ Stock ขั้นต่ำ จึงนำเข้าสินค้าด้วยจำนวนและขั้นต่ำเป็น 0 เพื่อทดสอบเท่านั้น ยอดเหล่านี้ไม่ใช่ยอดจริง และรูปที่ฝังใน Excel ยังไม่ได้นำเข้า

- เปิด Email Auth และยืนยันอีเมล; ปิดการสมัครสาธารณะ ให้ Admin เป็นผู้เชิญผู้ใช้
- Site URL ปัจจุบันคือ `https://winter-tech-inventory.github.io/inventory-system/` และอนุญาต redirect `https://winter-tech-inventory.github.io/inventory-system/**`
- Redirect สำหรับทดสอบในเครื่องยังคงอนุญาต `http://127.0.0.1:5500/**` และ `http://localhost:5500/**`
- หากย้าย repository หรือเปลี่ยนโดเมน ให้ปรับ Site URL และ Redirect URLs ใน Supabase Auth ให้ตรงกับ URL ใหม่
- `assets/js/config.js` เป็นไฟล์เฉพาะเครื่องและถูก `.gitignore`; ใส่ได้เฉพาะ Project URL กับ publishable/anon key ห้ามใส่ secret หรือ service-role key

## GitHub Pages

เว็บไซต์ที่เผยแพร่ปัจจุบัน: `https://winter-tech-inventory.github.io/inventory-system/` (repository: `winter-tech-inventory/inventory-system`)

Workflow ใน `.github/workflows/pages.yml` สร้าง `assets/js/config.js` ชั่วคราวใน GitHub Actions จาก Repository Variables ชื่อ `SUPABASE_URL` และ `SUPABASE_PUBLISHABLE_KEY` แล้ว Deploy ไฟล์ static โดยไม่ส่งไฟล์ config ในเครื่องขึ้น repository ค่า publishable key ใช้ในเว็บได้ แต่ห้ามตั้ง `service_role` หรือ `sb_secret_...` เป็นตัวแปรสำหรับ frontend

Workflow ใช้ Repository Variables ทั้งสองค่า และตั้งค่า GitHub Pages ให้ Deploy ด้วย GitHub Actions แล้ว หลัง Deploy ให้ทดสอบหน้าเว็บ, Login และการกู้คืนรหัสผ่านอีกครั้ง

1. สำหรับโปรเจกต์ทดสอบใหม่ ให้ตรวจ schema และรัน migrations ตามลำดับ `000_inventory_schema.sql`, `001_auth_and_read_only_rls.sql`, `002_inventory_transactions.sql` หากฐานข้อมูลมี schema อยู่แล้ว ห้ามรัน migration 000 โดยไม่ตรวจสอบก่อน
2. ผูกบัญชี Auth กับ `public.users` ผ่าน `public.inventory_auth_links` โดยใช้ Auth UUID; อย่าเก็บรหัสผ่านเดิมในตาราง mapping
3. Deploy `admin-invite-user` จาก `supabase/functions/admin-invite-user`; เก็บ secrets ไว้ฝั่ง Supabase เท่านั้น
4. ทดสอบ Login, RLS, RPC ทุก workflow, การอัปโหลด/ดาวน์โหลด และการกู้คืน Stock ในฐานข้อมูลทดสอบก่อนเผยแพร่

การเปลี่ยนแปลง Supabase ที่ทำไปเป็นของโปรเจกต์ทดสอบเท่านั้น ไม่มีการแก้ข้อมูล Production อย่าแทนระบบเดิมหรือปิด Render จนกว่าทดสอบครบและยืนยันการใช้งานจริงแล้ว โปรเจกต์ทดสอบอาจถูกพักอัตโนมัติบนแพ็กเกจ Free และต้อง Resume ก่อนใช้งาน
