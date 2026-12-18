// Bind one handle per row. Leave the rows in place until drop so scrolling and
// pointer capture keep working even while dragging through a long catalog.
const Reorder = (() => {
  function bind(list, selector, title, move) {
    const rows = [...list.querySelectorAll(selector)];
    rows.forEach((row,index) => {
      const handle = document.createElement('button');
      handle.type = 'button';
      handle.className = 'order-grip';
      const help = 'Drag to reorder, or use the up and down arrow keys';
      handle.title = help;
      handle.setAttribute('aria-label','Move '+title(row,index)+', position '+(index+1)+' of '+rows.length+'. '+help);
      handle.setAttribute('aria-keyshortcuts','ArrowUp ArrowDown');
      handle.disabled = rows.length < 2;
      handle.append(document.createElement('i'));
      row.prepend(handle);
      const commit = async (target,keyboard) => {
        if (target===index || target<0 || target>=rows.length) return;
        await move(index,target,row);
        if (keyboard && list.isConnected) list.querySelectorAll('.order-grip')[target]?.focus();
      };
      handle.onkeydown = event => {
        if (!['ArrowUp','ArrowDown'].includes(event.key)) return;
        event.preventDefault();
        commit(index+(event.key==='ArrowUp'?-1:1),true);
      };
      handle.onpointerdown = event => {
        if (!event.isPrimary || event.button!==0 || list.hasAttribute('data-dragging')) return;
        const pointer=event.pointerId, start=event.clientY;
        const initial=row.getBoundingClientRect().top, grab=start-initial;
        let target=index, y=start, frame, dragging=false, shift=0;
        const scrollers=[];
        for(let el=list;el;el=el.parentElement) {
          if (el.scrollHeight>el.clientHeight && /auto|scroll/.test(getComputedStyle(el).overflowY)) scrollers.push(el);
        }
        if (!scrollers.includes(document.scrollingElement)) scrollers.push(document.scrollingElement);
        function update() {
          if (!row.isConnected) return finish(false);
          for (const scroller of scrollers) {
            const {top,bottom}=scroller===document.scrollingElement ? {top:0,bottom:innerHeight} : scroller.getBoundingClientRect();
            const delta=y<top+38?-10:y>bottom-38?10:0;
            const before=scroller.scrollTop;
            if (delta) scroller.scrollBy({top:delta,behavior:'instant'});
            if (scroller.scrollTop!==before) break;
          }
          let next=index;
          rows.forEach((other,i)=>{
            if (i===index) return;
            const box=other.getBoundingClientRect();
            if (i<index && y<box.top+box.height/2) next=Math.min(next,i);
            if (i>index && y>box.top+box.height/2) next=Math.max(next,i);
          });
          if (next!==target) {
            rows[target].classList.remove('drop-before','drop-after');
            target=next;
            if (target!==index) rows[target].classList.add(target<index?'drop-before':'drop-after');
          }
          shift+=y-grab-row.getBoundingClientRect().top;
          row.style.translate='0 '+shift+'px';
        }
        function tick() {
          update();
          if (dragging) frame=requestAnimationFrame(tick);
        }
        function finish(save) {
          dragging=false;
          cancelAnimationFrame(frame);
          document.removeEventListener('keydown',cancel);
          handle.onpointermove=handle.onpointerup=handle.onpointercancel=handle.onlostpointercapture=null;
          if (handle.hasPointerCapture(pointer)) handle.releasePointerCapture(pointer);
          list.removeAttribute('data-dragging');
          row.classList.remove('order-dragging');
          row.style.removeProperty('translate');
          rows[target].classList.remove('drop-before','drop-after');
          if (save) commit(target,false);
        }
        function cancel(key) { if (key.key==='Escape') { key.preventDefault(); finish(false); } }
        handle.setPointerCapture(pointer);
        document.addEventListener('keydown',cancel);
        handle.onpointermove = e => {
          if (e.pointerId!==pointer) return;
          y=e.clientY;
          if (!dragging && Math.abs(y-start)>4) {
            dragging=true;
            list.setAttribute('data-dragging','');
            row.classList.add('order-dragging');
            tick();
          }
        };
        handle.onpointerup=e=>{
          if (e.pointerId!==pointer) return;
          if (dragging) { y=e.clientY; update(); }
          finish(dragging);
        };
        handle.onpointercancel=handle.onlostpointercapture=()=>finish(false);
      };
    });
  }
  return {bind};
})();
