'use client';

import Link from 'next/link';

export default function HomePage() {
  return (
    <>
      <style>{`
        :root { --purple:#30247f; --cyan:#0EA5C7; }
        .hero {
          position:relative;
          display:block;
          overflow:hidden;
          background:#000;
          line-height:0;
        }
        .hero picture, .hero img { display:block; width:100%; height:auto; }
        .hero-link {
          position:absolute;
          z-index:5;
          display:block;
          left:7.1%;
          top:77.1%;
          width:11.5%;
          height:10.7%;
          background:transparent;
          color:transparent;
          border:none;
          text-decoration:none;
        }
        @media (max-width:768px){
          .hero-link{
            left:50%;
            top:56.8%;
            width:27%;
            height:9%;
            transform:translate(-50%,-50%);
          }
        }
        .sr-only {
          position:absolute; width:1px; height:1px; padding:0; margin:-1px;
          overflow:hidden; clip:rect(0,0,0,0); white-space:nowrap; border:0;
        }
        .why { background:#fff; padding:44px 5% 48px; }
        .why h2 { margin:0 0 32px; text-align:center; color:var(--purple); font-family: var(--font-inter), Inter, sans-serif; font-size:28px; font-weight:900; letter-spacing:.4px; }
        .benefits { display:grid; grid-template-columns:repeat(3,1fr); gap:0; max-width:1180px; margin:0 auto; }
        .benefit { display:flex; align-items:center; gap:16px; padding:8px 28px; border-right:1px solid #e8e8ef; }
        .benefit:last-child { border-right:none; }
        .benefit img { width:64px; height:64px; object-fit:contain; flex-shrink:0; }
        .benefit h3 { color:var(--purple); font-size:13px; margin:0 0 4px; font-weight:900; letter-spacing:.3px; font-family: var(--font-inter), Inter, sans-serif; }
        .benefit p { margin:0; max-width:220px; font-size:12.5px; line-height:1.5; color:#333; font-family: var(--font-poppins), sans-serif; }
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
        }
      `}</style>

      <section className="hero" id="home" aria-label="Premium Coastal Flavors Delivered">
        <h1 className="sr-only">Premium Coastal Flavors Delivered — Hand-selected and naturally processed dry fish</h1>
        <picture>
          <source media="(max-width: 768px)" srcSet="/hero-mobile.jpg" />
          <img src="/hero-desktop.jpg" alt="Premium Coastal Flavors Delivered - dry fish on wooden board" width={1536} height={477} />
        </picture>
        <Link href="/shop" className="hero-link" aria-label="Shop Now" />
      </section>

      <section className="why" id="about">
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
