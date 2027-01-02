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

    /* Preview pages never send anything. */
    if (document.documentElement.hasAttribute('data-preview')) {
      btn.textContent = 'Send Message';
      btn.disabled = false;
      btn.style.opacity = '1';
      return;
    }

    /* Also keep a copy in the site's own enquiries inbox (best effort; email delivery below is unchanged). */
    try {
      var hp = document.querySelector('#contactForm input[name="botcheck"]');
      fetch('/api/contact', {
        method: 'POST',
        keepalive: true,
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: data.name,
          email: data.email,
          subject: document.getElementById('cf-subject').value,
          message: data.message,
          source_path: location.pathname.slice(0, 200),
          botcheck: !!(hp && hp.checked)
        })
      }).catch(function(){});
    } catch (err) {}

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

  // Consultation prices come from the CMS: /api/consultation-pricing returns the
  // published price of each visible card for the visitor's country (Cloudflare
  // geolocation, no third-party lookup). If it can't be reached, the prices in
  // the page (the base price) stay as they are.
  var PREVIEW = document.documentElement.hasAttribute('data-preview');

  function priceText(p) {
    var n = Number(p.amount);
    var s = n.toLocaleString ? n.toLocaleString(p.locale || 'en-IN') : String(n);
    return p.symbol + s;
  }

  function applyPricing(data) {
    if (!data || !data.cards || !data.cards.length) return;
    data.cards.forEach(function(card, i) {
      var el = document.getElementById('consult-price-' + (i + 1));
      if (!el || !card.price) return;
      while (el.firstChild) el.removeChild(el.firstChild);
      el.appendChild(document.createTextNode(priceText(card.price) + ' '));
      var per = document.createElement('span');
      per.className = 'consult-per';
      per.textContent = '/ ' + card.duration;
      el.appendChild(per);
      if (!card.is_base) {
        var note = document.createElement('div');
        note.className = 'consult-currency-note';
        note.style.cssText = 'font-family:var(--fm);font-size:.57rem;color:var(--dim);letter-spacing:.07em;margin-top:.3rem;opacity:.72;';
        note.textContent = 'Priced for ' + card.price.code + ' market';
        el.appendChild(note);
      }
    });
    var sub = document.getElementById('consult-subtitle');
    var first = data.cards[0];
    if (sub && data.subtitle_template && first.price) {
      sub.textContent = data.subtitle_template.replace('{price}', priceText(first.price))
        + (first.is_base ? '' : '  (' + first.price.code + ')');
    }
  }

  function loadPricing() {
    if (!document.getElementById('consult-price-1')) return;
    var url = (PREVIEW ? '/admin/preview' : '') + '/api/consultation-pricing';
    var country = /[?&]country=([A-Za-z]{2})(?:&|$)/.exec(location.search);
    if (country) url += '?country=' + country[1].toUpperCase();
    fetch(url, { credentials: 'same-origin', headers: { 'Accept': 'application/json' } })
      .then(function(r){ return r.ok ? r.json() : null; })
      .then(applyPricing)
      .catch(function(){ /* keep the base prices already in the page */ });
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', loadPricing);
  } else {
    loadPricing();
  }
})();
