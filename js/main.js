/* Jeet Thakur Portfolio — Main Script */
/*jeet-portfolio-v1*/
(function(){
  var isTouch=window.matchMedia('(hover:none)').matches;
  var dot,ring,mx,my,rx,ry;

  function initCursor(){
    dot=document.getElementById('cdot');
    ring=document.getElementById('cring');
    if(!dot||!ring)return;
    mx=window.innerWidth/2;my=window.innerHeight/2;rx=mx;ry=my;
    dot.style.opacity='0';
    ring.style.opacity='0';
    if(!isTouch){
      document.body.style.cursor='none';
      var cursorVisible=false;
      document.addEventListener('mousemove',function(e){
        mx=e.clientX;my=e.clientY;
        dot.style.left=mx+'px';dot.style.top=my+'px';
        if(!cursorVisible){
          cursorVisible=true;
          dot.style.opacity='1';
          ring.style.opacity='.8';
        }
      });
      (function loop(){rx+=(mx-rx)*.12;ry+=(my-ry)*.12;ring.style.left=rx+'px';ring.style.top=ry+'px';requestAnimationFrame(loop);})();
      document.querySelectorAll('a,button,.crow,.consult-card,.btag,.pill').forEach(function(el){
        el.addEventListener('mouseenter',function(){ring.style.width='50px';ring.style.height='50px';ring.style.borderColor='#e8a045';ring.style.opacity='1';});
        el.addEventListener('mouseleave',function(){ring.style.width='36px';ring.style.height='36px';ring.style.borderColor='rgba(255,255,255,.75)';ring.style.opacity='.85';});
      });
    }
  }

  function initHamburger(){
    var hbtn=document.getElementById('hbtn');
    var mmenu=document.getElementById('mmenu');
    if(hbtn){hbtn.addEventListener('click',function(){hbtn.classList.toggle('open');mmenu.classList.toggle('open');});}
    window.closeMM=function(){if(hbtn)hbtn.classList.remove('open');if(mmenu)mmenu.classList.remove('open');};
  }

  /* FLIP CARDS + CASE STUDY PAGES */
  window.openCS = function(id) {
    var page = document.getElementById('cspage-' + id);
    if (!page) return;
    document.querySelectorAll('.cs-page').forEach(function(p){ p.classList.remove('open'); });
    page.classList.add('open');
    document.body.style.overflow = 'hidden';
    page.scrollTo(0, 0);
  };

  window.closeCS = function() {
    document.querySelectorAll('.cs-page').forEach(function(p){ p.classList.remove('open'); });
    document.body.style.overflow = '';
  };

  /* PRODUCT CASE STUDY PAGE */
  window.openProdCS = function() {
    var page = document.getElementById('prodCSPage');
    if (!page) return;
    page.classList.add('open');
    document.body.style.overflow = 'hidden';
    page.scrollTo(0, 0);
  };

  window.closeProdCS = function() {
    var page = document.getElementById('prodCSPage');
    if (!page) return;
    page.classList.remove('open');
    document.body.style.overflow = '';
  };


  function initFlipCards() {
    var isTouch = window.matchMedia('(hover:none)').matches;
    document.querySelectorAll('.flip-card').forEach(function(card) {
      if (isTouch) {
        card.addEventListener('click', function(e) {
          if (e.target.classList.contains('fc-link') || e.target.closest('.fc-link')) return;
          if (!card.classList.contains('flipped')) {
            e.preventDefault();
            document.querySelectorAll('.flip-card').forEach(function(c){ if(c!==card) c.classList.remove('flipped'); });
            card.classList.add('flipped');
          } else {
            card.classList.remove('flipped');
          }
        });
      } else {
        card.addEventListener('mouseenter', function() { card.classList.add('flipped'); });
        card.addEventListener('mouseleave', function() { card.classList.remove('flipped'); });
        card.addEventListener('click', function(e) {
          if (!card.classList.contains('flipped')) return;
          var link = card.querySelector('.fc-link');
          if (link) {
            var href = link.getAttribute('href');
            if (href && href !== '#') { window.open(href, '_blank'); }
          }
        });
      }
    });
    // Tap outside any flipped card to unflip (mobile)
    if (isTouch) {
      document.addEventListener('click', function(e) {
        if (!e.target.closest('.flip-card')) {
          document.querySelectorAll('.flip-card.flipped').forEach(function(c){ c.classList.remove('flipped'); });
        }
      });
    }
  }

  function initCaseExpand(){
    window.tc=function(i){
      var panel=document.getElementById('cx'+i);
      var row=document.getElementById('cr'+i);
      if(!panel||!row)return;
      var isOpen=panel.classList.contains('open');
      document.querySelectorAll('.cexpand').forEach(function(p){p.classList.remove('open');});
      document.querySelectorAll('.crow').forEach(function(r){r.classList.remove('is-open');});
      if(!isOpen){
        panel.classList.add('open');row.classList.add('is-open');
        if(window.innerWidth<=768){setTimeout(function(){row.scrollIntoView({behavior:'smooth',block:'start'});},80);}
      }
    };
  }

  window.submitForm = function(e){
    e.preventDefault();
    var btn = document.querySelector('#contactForm .btn-primary');
    var successEl = document.getElementById('form-success');
    var errorEl = document.getElementById('form-error');

    /* Disable button while sending */
    btn.textContent = 'Sending...';
    btn.disabled = true;
    btn.style.opacity = '0.7';

    var data = {
      access_key: 'f8dc0f43-0cdd-4606-bac2-cc06f07988f6',
      name: document.getElementById('cf-name').value,
      email: document.getElementById('cf-email').value,
      subject: document.getElementById('cf-subject').value + ' - Portfolio Contact',
      message: document.getElementById('cf-msg').value,
      from_name: 'Portfolio Contact Form',
      botcheck: ''
    };

    fetch('https://api.web3forms.com/submit', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Accept': 'application/json' },
      body: JSON.stringify(data)
    })
    .then(function(res){ return res.json(); })
    .then(function(res){
      btn.textContent = 'Send Message';
      btn.disabled = false;
      btn.style.opacity = '1';
      if(res.success){
        document.getElementById('contactForm').reset();
        successEl.classList.add('show');
        setTimeout(function(){ successEl.classList.remove('show'); }, 5000);
      } else {
        errorEl.classList.add('show');
        setTimeout(function(){ errorEl.classList.remove('show'); }, 5000);
      }
    })
    .catch(function(){
      btn.textContent = 'Send Message';
      btn.disabled = false;
      btn.style.opacity = '1';
      errorEl.classList.add('show');
      setTimeout(function(){ errorEl.classList.remove('show'); }, 5000);
    });
  };

  function initCounters(){
    var els=document.querySelectorAll('[data-count]');
    var done=new WeakSet();
    var observer=new IntersectionObserver(function(entries){
      entries.forEach(function(entry){
        if(!entry.isIntersecting||done.has(entry.target))return;
        var el=entry.target;
        done.add(el);
        var target=parseFloat(el.getAttribute('data-count'));
        var suffix=el.getAttribute('data-suffix')||'';
        var duration=1600;
        var start=null;
        function step(ts){
          if(!start)start=ts;
          var p=Math.min((ts-start)/duration,1);
          var ease=1-Math.pow(1-p,4);
          el.textContent=Math.round(ease*target)+suffix;
          if(p<1){requestAnimationFrame(step);}else{el.textContent=target+suffix;}
        }
        requestAnimationFrame(step);
        observer.unobserve(el);
      });
    },{threshold:0,rootMargin:'0px 0px -20px 0px'});
    els.forEach(function(el){observer.observe(el);});
  }

  function initDynamicTitle(){
    var sections=[
      {id:'hero',          label:'Still reading reports others wrote?'},
      {id:'about',         label:'What does a real analyst look like?'},
      {id:'work',          label:'Think your data tells the full story?'},
      {id:'products',      label:'How much are you paying for middleware?'},
      {id:'experience',    label:'Want someone who owns the whole thing?'},
      {id:'education',     label:'Where does the edge come from?'},
      {id:'certifications',label:'Is your analyst keeping up?'},
      {id:'consultation',  label:'Need a second pair of eyes?'},
      {id:'contact',       label:'Ready to hire someone who actually finds it?'}
    ];
    var base='Jeet Thakur';
    var observer=new IntersectionObserver(function(entries){
      entries.forEach(function(entry){
        if(entry.isIntersecting){
          var match=sections.find(function(s){return s.id===entry.target.id;});
          if(match) document.title=match.label+' \u2013 '+base;
        }
      });
    },{threshold:0.3});
    sections.forEach(function(s){
      var el=document.getElementById(s.id);
      if(el) observer.observe(el);
    });
  }

  function initScrollProgress(){
    var bar=document.getElementById('scroll-progress');
    if(!bar)return;
    window.addEventListener('scroll',function(){
      var scrollTop=window.scrollY||document.documentElement.scrollTop;
      var docHeight=document.documentElement.scrollHeight-document.documentElement.clientHeight;
      var pct=docHeight>0?(scrollTop/docHeight)*100:0;
      bar.style.width=Math.min(pct,100)+'%';
    },{passive:true});
  }

  function initScrollSpy(){
    var links=document.querySelectorAll('.nlinks a[href^="#"]');
    var sections=[];
    links.forEach(function(a){
      var id=a.getAttribute('href').replace('#','');
      var el=document.getElementById(id);
      if(el) sections.push({el:el,link:a});
    });
    if(!sections.length)return;
    function onScroll(){
      var scrollY=window.scrollY+80;
      var atBottom=(window.innerHeight+window.scrollY)>=document.documentElement.scrollHeight-10;
      var current=null;
      if(atBottom){
        current=sections[sections.length-1];
      } else {
        sections.forEach(function(s){
          if(s.el.offsetTop<=scrollY) current=s;
        });
      }
      sections.forEach(function(s){s.link.classList.remove('nav-active');});
      if(current) current.link.classList.add('nav-active');
    }
    window.addEventListener('scroll',onScroll,{passive:true});
    onScroll();
  }

  

  /* Engagement layer: tool strip, scroll reveal, card spotlight/tilt, magnetic buttons.
     Everything is decorative and built from content already on the page. */
  function initEngage(){
    var reduce=window.matchMedia&&window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    var fine=window.matchMedia&&window.matchMedia('(hover: hover) and (pointer: fine)').matches;

    // Tool strip under the hero, from the skill pills (deduplicated, in page order)
    var hero=document.getElementById('hero');
    if(hero&&!document.querySelector('.tool-strip')){
      var seen={},names=[];
      // Tool groups first, the analysis-concepts group last; skip long phrases
      var groups=[].slice.call(document.querySelectorAll('#about .ski'));
      if(groups.length>1)groups.push(groups.shift());
      groups.forEach(function(g){g.querySelectorAll('.pill').forEach(function(p){
        var t=(p.textContent||'').trim();
        if(t&&t.length<=22&&!seen[t.toLowerCase()]){seen[t.toLowerCase()]=1;names.push(t);}
      });});
      if(names.length>5){
        var strip=document.createElement('div');
        strip.className='tool-strip';strip.setAttribute('aria-hidden','true');
        var track=document.createElement('div');track.className='tool-track';
        for(var k=0;k<2;k++)names.forEach(function(n){var s=document.createElement('span');s.textContent=n;track.appendChild(s);});
        strip.appendChild(track);
        hero.parentNode.insertBefore(strip,hero.nextSibling);
      }
    }

    // Scroll reveal for section blocks and staggered cards
    if(!reduce&&'IntersectionObserver' in window){
      var root=document.documentElement;
      var blocks=document.querySelectorAll('.reveal, .ey');
      var cards=document.querySelectorAll('.flip-card,.prod-card,.exp-card,.consult-card,.qa-card,.ski');
      cards.forEach(function(c){c.classList.add('rvc');});
      root.classList.add('rv-on');
      var io=new IntersectionObserver(function(entries){
        var n=0;
        entries.forEach(function(e){
          if(!e.isIntersecting)return;
          var el=e.target;
          if(el.classList.contains('rvc')){
            el.style.setProperty('--d',(Math.min(n++,5)*0.09)+'s');
            el.addEventListener('animationend',function done(ev){
              if(ev.animationName!=='cardIn')return;
              el.removeEventListener('animationend',done);
              el.classList.remove('rvc','in');el.style.removeProperty('--d');
            });
          }
          el.classList.add('in');
          io.unobserve(el);
        });
      },{threshold:0.12,rootMargin:'0px 0px -6% 0px'});
      blocks.forEach(function(b){io.observe(b);});
      cards.forEach(function(c){io.observe(c);});
    }

    if(!fine)return;

    // Spotlight that follows the pointer, plus a gentle tilt on some cards
    var tiltSel='.consult-card,.exp-card';
    document.querySelectorAll('.flip-card,.prod-card,.exp-card,.consult-card,.qa-card').forEach(function(c){
      var tilt=!reduce&&c.matches(tiltSel);
      c.addEventListener('pointermove',function(e){
        var r=c.getBoundingClientRect(),x=e.clientX-r.left,y=e.clientY-r.top;
        c.style.setProperty('--mx',x+'px');c.style.setProperty('--my',y+'px');
        if(tilt){
          var rx=((y/r.height)-.5)*-4,ry=((x/r.width)-.5)*4;
          c.style.transform='perspective(1000px) rotateX('+rx.toFixed(2)+'deg) rotateY('+ry.toFixed(2)+'deg) translateY(-4px)';
        }
      });
      c.addEventListener('pointerleave',function(){
        c.style.removeProperty('--mx');c.style.removeProperty('--my');
        if(tilt)c.style.transform='';
      });
    });

    // Magnetic call-to-action buttons
    if(reduce)return;
    document.querySelectorAll('.btn-primary,.ncta,.consult-btn,.prod-cs-btn').forEach(function(b){
      b.addEventListener('pointermove',function(e){
        var r=b.getBoundingClientRect();
        var dx=(e.clientX-(r.left+r.width/2))*.22,dy=(e.clientY-(r.top+r.height/2))*.3;
        b.style.translate=dx.toFixed(1)+'px '+dy.toFixed(1)+'px';
      });
      b.addEventListener('pointerleave',function(){
        var from=b.style.translate||'0px 0px';b.style.translate='';
        if(b.animate)b.animate([{translate:from},{translate:'0px 0px'}],{duration:450,easing:'cubic-bezier(.2,.7,.2,1)'});
      });
    });
  }

  if(document.readyState==='loading'){
    document.addEventListener('DOMContentLoaded',function(){initCursor();initHamburger();initCaseExpand();initCounters();initFlipCards();initDynamicTitle();initScrollProgress();initScrollSpy();initEngage();});
  }else{
    initCursor();initHamburger();initCaseExpand();initCounters();initFlipCards();initDynamicTitle();initScrollProgress();initScrollSpy();initEngage();
  }
})();



(function(){

  // PRICING TABLE: market-rate flat prices per region (not a conversion of Rs 500)
  // p1 = 30-min call, p2 = 1-hr consultation
  // India is the base (₹500). All other markets priced higher to reflect local value.
  var PRICING = {
    // ── INDIA (base) ──────────────────────────────────────────────────────────
    'IN': { symbol:'₹',  code:'INR', p1:500,   p2:500,   locale:'en-IN' },

    // ── SOUTH ASIA (affordable, slightly above India) ─────────────────────────
    'PK': { symbol:'Rs', code:'PKR', p1:3500,  p2:3500,  locale:'en-PK' },   // ~$12
    'BD': { symbol:'৳',  code:'BDT', p1:1500,  p2:1500,  locale:'bn-BD' },   // ~$14
    'LK': { symbol:'Rs', code:'LKR', p1:4000,  p2:4000,  locale:'en-LK' },   // ~$13
    'NP': { symbol:'Rs', code:'NPR', p1:1800,  p2:1800,  locale:'ne-NP' },   // ~$13

    // ── USA / CANADA ──────────────────────────────────────────────────────────
    'US': { symbol:'$',  code:'USD', p1:30,    p2:50,    locale:'en-US' },
    'CA': { symbol:'CA$',code:'CAD', p1:40,    p2:65,    locale:'en-CA' },

    // ── EUROPE (WESTERN) ─────────────────────────────────────────────────────
    'GB': { symbol:'£',  code:'GBP', p1:25,    p2:40,    locale:'en-GB' },
    'DE': { symbol:'€',  code:'EUR', p1:28,    p2:45,    locale:'de-DE' },
    'FR': { symbol:'€',  code:'EUR', p1:28,    p2:45,    locale:'fr-FR' },
    'IT': { symbol:'€',  code:'EUR', p1:25,    p2:40,    locale:'it-IT' },
    'ES': { symbol:'€',  code:'EUR', p1:25,    p2:40,    locale:'es-ES' },
    'NL': { symbol:'€',  code:'EUR', p1:28,    p2:45,    locale:'nl-NL' },
    'CH': { symbol:'Fr', code:'CHF', p1:30,    p2:50,    locale:'de-CH' },
    'SE': { symbol:'kr', code:'SEK', p1:320,   p2:520,   locale:'sv-SE' },
    'NO': { symbol:'kr', code:'NOK', p1:320,   p2:520,   locale:'nb-NO' },
    'DK': { symbol:'kr', code:'DKK', p1:210,   p2:340,   locale:'da-DK' },
    'FI': { symbol:'€',  code:'EUR', p1:28,    p2:45,    locale:'fi-FI' },
    'AT': { symbol:'€',  code:'EUR', p1:28,    p2:45,    locale:'de-AT' },
    'BE': { symbol:'€',  code:'EUR', p1:28,    p2:45,    locale:'fr-BE' },
    'PL': { symbol:'zł', code:'PLN', p1:120,   p2:195,   locale:'pl-PL' },

    // ── MIDDLE EAST ───────────────────────────────────────────────────────────
    'AE': { symbol:'د.إ',code:'AED', p1:110,   p2:180,   locale:'ar-AE' },
    'SA': { symbol:'﷼',  code:'SAR', p1:110,   p2:185,   locale:'ar-SA' },
    'QA': { symbol:'ر.ق',code:'QAR', p1:110,   p2:180,   locale:'ar-QA' },
    'KW': { symbol:'د.ك',code:'KWD', p1:9,     p2:15,    locale:'ar-KW' },
    'BH': { symbol:'BD', code:'BHD', p1:11,    p2:18,    locale:'ar-BH' },
    'OM': { symbol:'ر.ع',code:'OMR', p1:11,    p2:19,    locale:'ar-OM' },

    // ── ASIA PACIFIC ──────────────────────────────────────────────────────────
    'AU': { symbol:'A$', code:'AUD', p1:45,    p2:75,    locale:'en-AU' },
    'NZ': { symbol:'NZ$',code:'NZD', p1:50,    p2:80,    locale:'en-NZ' },
    'SG': { symbol:'S$', code:'SGD', p1:40,    p2:65,    locale:'en-SG' },
    'HK': { symbol:'HK$',code:'HKD', p1:230,   p2:380,   locale:'zh-HK' },
    'JP': { symbol:'¥',  code:'JPY', p1:4500,  p2:7500,  locale:'ja-JP' },
    'KR': { symbol:'₩',  code:'KRW', p1:40000, p2:65000, locale:'ko-KR' },
    'CN': { symbol:'¥',  code:'CNY', p1:215,   p2:360,   locale:'zh-CN' },
    'TW': { symbol:'NT$',code:'TWD', p1:950,   p2:1550,  locale:'zh-TW' },
    'MY': { symbol:'RM', code:'MYR', p1:140,   p2:230,   locale:'ms-MY' },
    'ID': { symbol:'Rp', code:'IDR', p1:470000,p2:780000,locale:'id-ID' },
    'TH': { symbol:'฿',  code:'THB', p1:1100,  p2:1800,  locale:'th-TH' },
    'PH': { symbol:'₱',  code:'PHP', p1:1700,  p2:2800,  locale:'en-PH' },
    'VN': { symbol:'₫',  code:'VND', p1:760000,p2:1260000,locale:'vi-VN' },

    // ── AFRICA ────────────────────────────────────────────────────────────────
    'ZA': { symbol:'R',  code:'ZAR', p1:550,   p2:900,   locale:'en-ZA' },
    'NG': { symbol:'₦',  code:'NGN', p1:48000, p2:80000, locale:'en-NG' },
    'KE': { symbol:'KSh',code:'KES', p1:3900,  p2:6500,  locale:'sw-KE' },
    'GH': { symbol:'GH₵',code:'GHS', p1:460,   p2:760,   locale:'en-GH' },
    'EG': { symbol:'E£', code:'EGP', p1:1500,  p2:2500,  locale:'ar-EG' },

    // ── LATIN AMERICA ─────────────────────────────────────────────────────────
    'MX': { symbol:'MX$',code:'MXN', p1:510,   p2:850,   locale:'es-MX' },
    'BR': { symbol:'R$', code:'BRL', p1:160,   p2:265,   locale:'pt-BR' },
    'AR': { symbol:'$',  code:'ARS', p1:30000, p2:50000, locale:'es-AR' },
    'CL': { symbol:'$',  code:'CLP', p1:28000, p2:46000, locale:'es-CL' },
    'CO': { symbol:'$',  code:'COP', p1:125000,p2:205000,locale:'es-CO' },
  };

  var DEFAULT = PRICING['IN'];

  function fmt(amount, locale) {
    return amount.toLocaleString(locale);
  }

  function applyPricing(p) {
    var p1el = document.getElementById('consult-price-1');
    var p2el = document.getElementById('consult-price-2');
    var sub  = document.getElementById('consult-subtitle');

    var price1 = p.symbol + fmt(p.p1, p.locale);
    var price2 = p.symbol + fmt(p.p2, p.locale);

    if (p1el) p1el.innerHTML = price1 + ' <span class="consult-per">/ 30 min</span>';
    if (p2el) p2el.innerHTML = price2 + ' <span class="consult-per">/ 1 hr</span>';

    var isIndia = p.code === 'INR';
    if (sub) {
      sub.textContent = 'Weekend calls · ' + price1 + ' · WhatsApp to schedule'
        + (isIndia ? '' : '  (' + p.code + ')');
    }

    // Show a small note under prices for non-India visitors
    if (!isIndia) {
      [p1el, p2el].forEach(function(el) {
        if (!el) return;
        var note = el.querySelector('.consult-currency-note');
        if (!note) {
          note = document.createElement('div');
          note.className = 'consult-currency-note';
          note.style.cssText = 'font-family:var(--fm);font-size:.57rem;color:var(--dim);letter-spacing:.07em;margin-top:.3rem;opacity:.72;';
          el.appendChild(note);
        }
        note.textContent = 'Priced for ' + p.code + ' market';
      });
    }
  }

  function detectAndApply() {
    fetch('https://ipapi.co/json/', { signal: AbortSignal.timeout ? AbortSignal.timeout(4000) : undefined })
      .then(function(r){ return r.json(); })
      .then(function(data) {
        var code = (data && data.country_code) ? data.country_code.toUpperCase() : 'IN';
        var pricing = PRICING[code] || DEFAULT;
        applyPricing(pricing);
      })
      .catch(function() {
        applyPricing(DEFAULT);
      });
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', detectAndApply);
  } else {
    detectAndApply();
  }
})();
