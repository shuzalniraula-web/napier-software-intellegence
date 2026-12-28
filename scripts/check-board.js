const { tools } = require('./node_modules/@opencode/agent/dist/index.js');

async function checkBoard() {
  const tab = await tools.browser.tabs.open({ url: "https://napier-software-intelligence.shuzalniraula.workers.dev/?v=" + Date.now(), focus: true });
  await tools.browser.wait({ tabID: tab.id, condition: "load" });
  await tools.browser.evaluate({ tabID: tab.id, script: `(() => { const b=document.querySelector('[aria-label="Open Nykst feature board"]'); if(b) b.click(); return 'opened'; })()` }).catch(()=>{});
  await tools.browser.wait({ tabID: tab.id, condition: "text", text: "Everything", timeoutMs: 15000 }).catch(()=>{});
  const r = await tools.browser.evaluate({ tabID: tab.id, script: `(() => { const board=[...document.querySelectorAll('div')].find(d=>String(d.className||'').includes('e8f4ec')); const tiles=board?board.querySelectorAll('button'):[]; const boardEl=board; return { scrollHeight: boardEl?boardEl.scrollHeight:0, clientHeight: boardEl?boardEl.clientHeight:0, firstTileHeight: boardEl?boardEl.querySelector('button')?getComputedStyle(boardEl.querySelector('button')).height:null, tileCount: tiles.length, rows: board?board.querySelectorAll('section').length:0 } })()` });
  return JSON.stringify(r.value || r).slice(0, 500);
}

checkBoard().then(console.log).catch(console.error);