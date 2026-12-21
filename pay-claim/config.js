/* ตั้งค่าการเชื่อมต่อ — ถ้าเว้น api ไว้ ระบบจะทำงานแบบเดิม (ใน Claude หรือเก็บในเครื่อง)
   ถ้าใส่ URL ของ Apps Script (ลงท้ายด้วย /exec) ระบบจะให้ล็อกอินด้วยชื่อ+รหัสผ่านของแผนก
   และเก็บข้อมูลใน Google Sheet เดียวกันทุกเครื่อง */
window.OTPAY_CONFIG = { api: 'https://script.google.com/macros/s/AKfycbz7ZWF0EMJHtPL8ro4kuZveT9_5O9ho1HSl_VLUjb3Hqvh_Fhs4SIedTpSzYvi1SNVt/exec' };
