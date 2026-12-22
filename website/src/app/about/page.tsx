

export default function AboutPage() {
  return (
    <>
      <style>{`
        .why { background:#fff; padding:44px 5% 48px; }
        .why h2 { margin:0 0 32px; text-align:center; color:#30247f; font-family: var(--font-inter), Inter, sans-serif; font-size:28px; font-weight:900; letter-spacing:.4px; }
        .benefits { display:grid; grid-template-columns:repeat(3,1fr); gap:0; max-width:1180px; margin:0 auto; }
        .benefit { display:flex; align-items:center; gap:16px; padding:8px 28px; border-right:1px solid #e8e8ef; }
        .benefit:last-child { border-right:none; }
        .benefit img { width:64px; height:64px; object-fit:contain; flex-shrink:0; }
        .benefit h3 { color:#30247f; font-size:13px; margin:0 0 4px; font-weight:900; letter-spacing:.3px; font-family: var(--font-inter), Inter, sans-serif; }
        .benefit p { margin:0; max-width:220px; font-size:12.5px; line-height:1.5; color:#333; font-family: var(--font-poppins), sans-serif; }
        .about-hero { background:#30247f; color:#fff; padding:44px 5% 42px; text-align:center; }
        .about-hero h1 { margin:0; font-size:32px; font-weight:900; letter-spacing:.3px; }
        .about-hero p { margin:10px auto 0; max-width:640px; color:rgba(255,255,255,.8); font-size:13px; line-height:1.6; }
        .about-section { background:#fff; padding:0 5% 48px; }
        .about-grid { max-width:1100px; margin:0 auto; display:grid; grid-template-columns:1fr 1fr; gap:0; border-top:1px solid #e8e8ef; border-bottom:1px solid #e8e8ef; }
        .about-block { padding:28px 28px; border-right:1px solid #e8e8ef; }
        .about-block:last-child { border-right:none; }
        .about-block h2 { margin:0 0 10px; color:#30247f; font-size:16px; font-weight:900; letter-spacing:.3px; }
        .about-block p, .about-block li { font-size:13px; line-height:1.7; color:#333; }
        .about-block ul { margin:0; padding-left:18px; }
        @media (max-width:1024px){
          .why{padding:36px 4% 40px;}
          .benefits{gap:0;}
          .benefit{padding:8px 16px; gap:12px;}
          .benefit img{width:56px; height:56px;}
          .benefit h3{font-size:12px;}
          .benefit p{font-size:11.5px; max-width:180px;}
        }
        @media (max-width:860px){
          .why{padding:32px 24px 36px;}
          .benefits{grid-template-columns:1fr; gap:24px;}
          .benefit{flex-direction:column; align-items:center; text-align:center; border-right:none; padding:0; gap:10px;}
          .benefit img{width:56px; height:56px;}
          .benefit h3, .benefit p{text-align:center; max-width:320px;}
        }
        @media (max-width:768px){
          .why{padding:32px 20px 36px;}
          .why h2{font-size:22px; margin-bottom:22px;}
          .about-hero{padding:32px 20px 36px;}
          .about-hero h1{font-size:26px;}
          .about-grid{grid-template-columns:1fr; border:none;}
          .about-block{border-right:none; border-bottom:1px solid #e8e8ef; padding:20px 0;}
          .about-block:last-child{border-bottom:none;}
        }
      `}</style>

      <section className="about-hero">
        <h1>About Rameswaram Dry Fish</h1>
        <p>From the coast of Rameswaram to your home — premium, 100% natural, hygienically packed dry fish.</p>
      </section>

      <section className="about-section">
        <div className="about-grid">
          <div id="our-story" className="about-block">
            <h2>Our Story</h2>
            <p>Rameswaram Dry Fish was built by coastal families who have sun-dried fish for generations. We hand-select fresh catch every morning, clean and salt it traditionally, and sun-dry without artificial preservatives — so you get authentic coastal flavour, delivered fresh across Tamil Nadu.</p>
          </div>
          <div id="quality" className="about-block">
            <h2>Quality Process</h2>
            <ul>
              <li>Hand-selected premium catch, cleaned and hygienically processed.</li>
              <li>Traditional sun-drying — no artificial preservatives.</li>
              <li>Sealed packaging with quality checks before dispatch.</li>
              <li>Delivered via trusted couriers; cold-chain where needed.</li>
            </ul>
          </div>
        </div>
      </section>

      <section className="why" id="why-choose-us">
        <h2>WHY CHOOSE US</h2>
        <div className="benefits">
          <div className="benefit">
            <img src="/benefit-1.png" alt="Premium Quality" />
            <div>
              <h3>PREMIUM QUALITY:</h3>
              <p>Hand-selected and naturally processed for the best taste.</p>
            </div>
          </div>
          <div className="benefit">
            <img src="/benefit-2.png" alt="100% Natural" />
            <div>
              <h3>100% NATURAL:</h3>
              <p>Sun-dried with no artificial preservatives.</p>
            </div>
          </div>
          <div className="benefit">
            <img src="/benefit-3.png" alt="Hygienic Packaging" />
            <div>
              <h3>HYGIENIC PACKAGING:</h3>
              <p>Sealed fresh for safe and secure delivery.</p>
            </div>
          </div>
        </div>
      </section>
    </>
  );
}
