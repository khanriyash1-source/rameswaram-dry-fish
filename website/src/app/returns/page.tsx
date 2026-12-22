import Link from 'next/link';
export default function ReturnsPage() {
  return (
    <>
      <style>{`
        .help-hero { background:#30247f; color:#fff; padding:44px 5% 42px; text-align:center; }
        .help-hero h1 { margin:0; font-size:32px; font-weight:900; }
        .help-hero p { margin:10px auto 0; color:rgba(255,255,255,.8); font-size:13px; max-width:600px; line-height:1.6; }
        .help-wrap { background:#fff; padding:40px 5% 48px; }
        .help-card { max-width:900px; margin:0 auto; border:1px solid #e8e8ef; padding:28px; }
        .help-card p { font-size:13px; line-height:1.7; color:#333; margin:0 0 12px; }
        .help-card a { color:#30247f; font-weight:700; text-decoration:none; }
      `}</style>
      <section className="help-hero"><h1>Return & Refund</h1><p>Quality is guaranteed — here is how returns work.</p></section>
      <section className="help-wrap"><div className="help-card">
        <p>If your package is damaged in transit or wrong item delivered, report within 24 hours with photos on <a href="https://wa.me/919840443055">WhatsApp +91 98404 43055</a> or <a href="mailto:nama@rameswaram.com">nama@rameswaram.com</a>.</p>
        <p>Perishable food items cannot be returned once seal is broken, unless defective. Approved refunds are processed within 3–5 business days to original payment method.</p>
        <p><Link href="/contact">Need help?</Link></p>
      </div></section>
    </>
  );
}
