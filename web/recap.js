const Recap = (() => {
  const node = (tag,cls,text) => {
    const el=document.createElement(tag);
    el.className=cls;
    if (text!=null) el.textContent=text;
    return el;
  };
  const number = value => value.toLocaleString();
  function duration(seconds) {
    const minutes=Math.floor(seconds/60);
    if (!minutes) return Math.floor(seconds)+'s';
    return minutes>=60 ? number(Math.floor(minutes/60))+'h '+minutes%60+'m' : number(minutes)+'m';
  }
  function reel() {
    const art=node('span','recap-art');
    art.setAttribute('aria-hidden','true');
    art.append(node('span','recap-strip'),node('span','recap-disc'),node('span','recap-burst'));
    return art;
  }
  function mount(parent,user) {
    const trigger=node('button','recap-ticket');
    trigger.setAttribute('aria-label','View MyFlix Wrapped 2026');
    const title=node('span','');
    title.append(node('small','','YOUR YEAR IN CINEMA'),node('strong','','MyFlix Wrapped 2026 is here'));
    trigger.append(title,reel(),node('span','recap-open','View Wrapped \u2197'));
    trigger.onclick=()=>open(user);
    const heading=parent.querySelector(':scope > .store-library-heading, :scope > .theme-library-heading');
    if (heading) heading.after(trigger); else parent.prepend(trigger);
  }
  function summary(data,firstName) {
    const canvas=node('canvas','recap-print');
    canvas.width=1080; canvas.height=1350;
    const ctx=canvas.getContext('2d');
    const ink='#14102d', ivory='#fff3d5', lemon='#edff62', pink='#ff91ab';
    ctx.fillStyle=ink;ctx.fillRect(0,0,1080,1350);
    ctx.save();
    ctx.translate(931,120);
    for(let i=0;i<32;i++) {
      ctx.rotate(Math.PI/16);
      ctx.fillStyle=i%2?pink:'#ff5222';ctx.fillRect(0,-10,225,20);
    }
    ctx.fillStyle=lemon;ctx.beginPath();ctx.arc(0,0,78,0,Math.PI*2);ctx.fill();
    ctx.restore();
    function line(text,y,size,color=ivory,width=930,x=74) {
      ctx.fillStyle=color;
      ctx.font='800 '+size+'px "Recap Sign", sans-serif';
      ctx.fillText(text,x,y,width);
    }
    line('MYFLIX   /   2026',111,46,lemon);
    line('WRAPPED',290,176,ivory,603);
    line(firstName.toUpperCase()+'   /   YOUR YEAR IN CINEMA',386,44,pink);
    line(duration(data.seconds),596,173,lemon);
    line('TIME SPENT WELL',659,42);
    const labels=[['FILMS',number(data.movies)],['EPISODES',number(data.episodes)],['TOP GENRE',data.genres[0]?.name||'N/A']];
    labels.forEach(([name,value],i)=>{
      line(name,775,35,pink,280,74+i*316);
      line(value,870,78,ivory,280,74+i*316);
    });
    ctx.fillStyle=lemon; ctx.fillRect(74,945,932,215);
    line('YOUR CINEMA PERSONALITY',1011,37,ink,858,109);
    line(data.personality[0].toUpperCase(),1117,88,ink,858,109);
    line('LONGEST BINGE   /   '+duration(data.binge.seconds),1251,45);
    line('Based on recorded 2026 sessions',1300,28,pink);
    canvas.setAttribute('aria-label','MyFlix Wrapped 2026 summary for '+firstName);
    return canvas;
  }

  function chapters(data,name,flow) {
    const sections=[];
    function chapter(label,style) {
      const section=node('section','recap-page '+style);
      const inner=node('div','recap-inner');
      const count=sections.length+1;
      inner.append(node('h2','recap-kicker','0'+count+' / 09   +   '+label));
      section.append(inner);
      flow.append(section);
      sections.push(section);
      return inner;
    }
    const title=text=>node('strong','recap-big',text);
    const copy=text=>node('p','recap-copy',text);
    const intro=chapter('Your year in cinema','recap-dark recap-intro');
    intro.append(reel(),title(name+', this is your 2026.'),copy('Based on dated sessions since '+
      new Date(data.first).toLocaleDateString(undefined,{dateStyle:'long'})+'. Earlier undated viewing is not included.'),
      node('span','recap-scroll','Scroll to roll the film \u2193'));

    const time=chapter('Time spent well','recap-citrus');
    time.append(title(duration(data.seconds)),copy('Across '+number(data.plays)+' recorded '+(data.plays===1?'play':'plays')+'. Pauses and skipped scenes stayed off the clock.'));
    const movies=chapter('The big screen','recap-blue');
    movies.append(title(number(data.movies)),copy(data.movies===1?'One film made it to the credits.':'Different films finished. Rewatches count toward your time, not twice here.'));
    const tv=chapter('Just one more episode','recap-pink');
    tv.append(title(number(data.episodes)),copy('Episodes finished. You spent time with '+number(data.shows)+' series.'));
    const dna=chapter('Cinematic DNA','recap-dark');
    if (!data.genres.length) dna.append(copy('Your recorded titles have no genre information yet.'));
    for (const genre of data.genres) {
      const bar=node('div','recap-genre');
      const fill=node('i','');
      fill.style.width=100*genre.seconds/data.genres[0].seconds+'%';
      bar.append(node('strong','',genre.name),node('span','',duration(genre.seconds)),fill);
      dna.append(bar);
    }
    if (data.genres.length) dna.append(copy('Ranked by watch time. A title can belong to more than one genre.'));
    const faces=chapter('Familiar faces','recap-cream');
    for (const [role,people] of [['Actors',data.actors],['Directors',data.directors]]) {
      const row=node('div','recap-faces');
      faces.append(node('h3','',role),row);
      if (!people.length) row.append(copy('No matching credits yet.'));
      for(const person of people) {
        const figure=node('figure','');
        const head=node('div','recap-head',person.name.slice(0,1));
        if (/^\/[\w.-]+$/.test(person.photo)) {
          const photo=node('img','');photo.alt='';photo.src='https://image.tmdb.org/t/p/w185'+person.photo;
          photo.onerror=()=>photo.remove();
          head.append(photo);
        }
        figure.append(head,node('figcaption','',person.name),node('small','',person.count+(person.count===1?' title':' titles')));
        row.append(figure);
      }
    }
    faces.append(copy('Distinct movie and series credits. Each show counts once.'));
    const binge=chapter('Your longest binge','recap-blue');
    binge.append(title(duration(data.binge.seconds)),copy(new Date(data.binge.start).toLocaleDateString(undefined,{month:'long',day:'numeric'})+
      ' / '+data.binge.plays+(data.binge.plays===1?' play':' plays')),copy('Breaks of 30 minutes or less link plays together. Only watch time counts.'));
    const identity=chapter('Your personality','recap-citrus');
    identity.append(title(data.personality[0]),copy(data.personality[1]));
    const end=chapter('Final credits','recap-dark recap-last');
    const canvas=summary(data,name);
    const download=node('a','recap-save','Download summary \u2193');
    download.href=canvas.toDataURL('image/png');
    download.download='MyFlix-Wrapped-2026.png';
    end.append(canvas,download);
    return sections;
  }
  async function open(user) {
    const modal=node('dialog','recap-modal');
    modal.setAttribute('aria-label','MyFlix Wrapped 2026');
    const close=node('button','recap-close','\u00d7');
    close.setAttribute('aria-label','Close Wrapped');
    close.onclick=()=>modal.close();
    const flow=node('div','recap-flow');
    flow.tabIndex=0;
    const status=node('section','recap-page recap-dark recap-intro');
    status.setAttribute('role','status');
    function message(heading,detail,label,action) {
      const inner=node('div','recap-inner');
      inner.append(reel(),node('small','recap-kicker','MyFlix Wrapped / 2026'),
        node('h2','recap-big',heading),node('p','recap-copy',detail));
      if (action) {
        const button=node('button','recap-action',label);
        button.onclick=action;
        inner.append(button);
      }
      status.replaceChildren(inner);
    }
    message('Developing your film','Gathering your recorded screenings.');
    flow.append(status);
    modal.append(close,flow);
    document.body.append(modal);
    modal.addEventListener('close',()=>modal.remove(),{once:true});
    modal.showModal();
    try {
      const from=new Date(2026,0,1).getTime(), to=new Date(2027,0,1).getTime();
      const data=await apiRequest('/api/account/wrapped/2026?from='+from+'&to='+to);
      if (!modal.open || user.id!==currentUser?.id) return modal.close();
      if (data.first === null && data.plays === 0) {
        message('Your opening night awaits','No dated screenings for this account in 2026 yet. Watch a title while signed in, then come back after your progress saves. Older watch totals have no dates, so they stay out of this recap.','Back to Lobby',()=>modal.close());
        return;
      }
      if (!Number.isFinite(data.first) || !data.plays) throw new Error('Invalid recap');
      await document.fonts.load('800 80px "Recap Sign"').catch(()=>{});
      if (!modal.open || user.id!==currentUser?.id) return;
      status.remove();
      const sections=chapters(data,user.firstName || 'Viewer',flow);
      const dots=node('nav','recap-dots');
      dots.setAttribute('aria-label','Wrapped chapters');
      const buttons=sections.map(section=>{
        const dot=node('button','');
        dot.setAttribute('aria-label',section.querySelector('h2').textContent);
        dot.onclick=()=>section.scrollIntoView({block:'start'});
        dots.append(dot);return dot;
      });
      modal.append(dots);
      function highlight() {
        const at=flow.scrollTop+flow.clientHeight/2;
        let index=sections.length-1;
        while(index>0 && sections[index].offsetTop>at) index--;
        buttons.forEach((dot,i)=>dot.setAttribute('aria-current',String(i===index)));
      }
      flow.onscroll=highlight;
      highlight();
      flow.focus();
    } catch (error) {
      if (!modal.open || user.id!==currentUser?.id) return modal.close();
      modal.querySelector('.recap-dots')?.remove();
      flow.replaceChildren(status);
      if (error.status===401) {
        message('Sign in again','Your session has expired. Sign back in to see your private recap.','Go to Account',()=>{modal.close();navigateLibrary('account');});
      } else {
        message('Intermission','We couldn\u2019t open your recap. This is a loading error, not a sign that your watch history is empty.','Try again',()=>{modal.close();open(user);});
      }
    }
  }
  return { mount };
})();
