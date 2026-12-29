// Both versions of the same standalone Apps Script project share one isolated
// Lake Otis order store and the Admin catalog. No live spreadsheet or mail.
function linkRun_(verify,run) {
  try {
    const principal = verify();
    const lock = LockService.getScriptLock();
    pilotRequire_(lock.tryLock(6000),'Another update is saving. Please retry.',503);
    try {
      pilotRequire_(verify() === principal,'Access changed. Reopen your link.',403);
      const props = PropertiesService.getScriptProperties();
      let catalog;
      const getCatalog = () => {
        if (!catalog) {
          const all = adminCatalog_(props,SHARED_TEST_PRODUCTS_,'read',{}).products;
          catalog = {products:all.filter(p=>p.active),unavailable:all.filter(p=>!p.active),staff:[]};
        }
        return catalog;
      };
      const result = run(pilotStorage_(props,SHARED_KEY_),getCatalog,principal);
      return {ok:true,data:result};
    } finally {lock.releaseLock();}
  } catch(e) {return sharedFailure_(e);}
}

function linkPage_(role) {
  const page = HtmlService.createHtmlOutputFromFile('Pilot');
  page.setContent(page.getContent().replace('"__PILOT_VIEW__"',JSON.stringify(role)));
  return page.setTitle('Lake Otis | '+role[0].toUpperCase()+role.slice(1))
    .addMetaTag('viewport','width=device-width, initial-scale=1, viewport-fit=cover');
}
