const test=require('node:test');
const assert=require('node:assert/strict');
const vm=require('node:vm');
const {readFileSync}=require('node:fs');
const {resolve}=require('node:path');
const source=readFileSync(resolve(__dirname,'../../admin/lists.js'),'utf8');
const lists=vm.runInNewContext(source+'\nQuickLists',{TextDecoder});
const read=text=>JSON.parse(JSON.stringify(lists.parse(text)));

test('Desktop lists keep only active, unique names and preserve exact paths',()=>{
  const rows=[
    '!HDR\tPROD\tVER','HDR\tQuickBooks\t1','!VEND\tNAME','VEND\tIgnore',
    '!CUST\tREFNUM\tNAME\tBADDR1\tHIDDEN\tEMAIL',
    'CUST\t2\t"Retail:Midtown, East"\t"First line\r\nSecond line"\tN\tignore@example.test',
    'CUST\t3\tPaused\t\tY\t','CUST\t4\tRetail:Midtown, East\t\tN\t',
    '!INVITEM\tNAME\tHIDDEN\tPRICE\tDESC',
    'INVITEM\t"Merch:12"" signs"\tN\t12\tA sign',
    'INVITEM\tOld item\tY\t9\tOld price',
    'INVITEM\tCoffee:Roast 10\tN\t0\t','INVITEM\tCoffee:Roast 2\tN\t0\t'
  ];
  assert.deepEqual(read(rows.join('\r\n')),{customers:['Retail:Midtown, East'],items:['Coffee:Roast 2','Coffee:Roast 10','Merch:12" signs']});
  assert.deepEqual(read('!INVITEM\tNAME\rINVITEM\tBags'),{customers:[],items:['Bags']});
  assert.deepEqual(read('!CUST\tNAME\nCUST\tRetail:West\n'),{customers:['Retail:West'],items:[]});
});

test('CSV supports columns, independent lists and typed rows',()=>{
  assert.deepEqual(read('\uFEFFCustomer,Item,Price\n"A, B","Lemon, lime",7\nC,,4\n,Milk,8'),{customers:['A, B','C'],items:['Lemon, lime','Milk']});
  assert.deepEqual(read('Customer Full Name,Item Full Name,Active\nA,Tea,Yes\nB,Sugar,No'),{customers:['A'],items:['Tea']});
  assert.deepEqual(read('Type,Full Name,Inactive\nItem,Tea,0\nCustomer,A,false\nItem,Milk,true'),{customers:['A'],items:['Tea']});
  assert.deepEqual(read('Item\nTea\nTea\n'),{customers:[],items:['Tea']});
  assert.deepEqual(read('Item,Status\nTea,Active\nCoffee,Inactive'),{customers:[],items:['Tea']});
  assert.deepEqual(read('Customer Full Name\nParent:Office'),{customers:['Parent:Office'],items:[]});
});

test('a local file can be read directly without sending its contents elsewhere',async()=>{
  const file=new File(['!CUST\tNAME\tHIDDEN\nCUST\tShop\tN\n!INVITEM\tNAME\tHIDDEN\nINVITEM\tCafé:Tea\tN'],'items.iif');
  assert.deepEqual(read(lists.decode(await file.arrayBuffer())),{customers:['Shop'],items:['Café:Tea']});
});

test('decoding recognizes BOMs and older Windows exports',()=>{
  const sample='Item\nCrème';
  assert.equal(lists.decode(Buffer.from('\uFEFF'+sample,'utf8')),sample);
  assert.equal(lists.decode(Buffer.from('\uFEFF'+sample,'utf16le')),sample);
  assert.equal(lists.decode(Buffer.from('\uFEFF'+sample,'utf16le').swap16()),sample);
  assert.equal(lists.decode(Uint8Array.of(0x41,0x92,0x42).buffer),'A’B');
  assert.throws(()=>lists.decode(Buffer.from([0xff,0xfe,0xab])),/encoding/);
  assert.throws(()=>lists.decode(new ArrayBuffer(0)),/empty/);
  assert.throws(()=>lists.decode(new ArrayBuffer(12*1024*1024+1)),/12 MB/);
});

test('reject malformed lists, ambiguity, transactions and inactive-only data without echoing inputs',()=>{
  for (const invalid of [
    '','a\x00b','Name\nAnything','Customer,Customer Full Name\nA,B','Type,Full Name\nOther,Secret',
    'RefNumber,Customer,Item,Quantity\n1,Shop,Tea,2','Item,Price\nTea,4,9','Item\n"Unclosed','Item\n"Tea"extra','Customer,Active\nHidden,N',
    'Item\nA::B','Item\nA:B\na: B','Item\n"Tea\nCoffee"','Item\n=Secret()','Item\n +Secret','Item\n@Secret',
    'Item\n\u202ESecret','Item\n-Secret','!CUST\tNAME\nCUST\tPrivate\n!TRNS\tNAME',
    '!INVITEM\tNAME\tHIDDEN\nINVITEM\tSecret\tUnknown','!INVITEM\tNAME\tHIDDEN\nINVITEM\tSecret',
    '!INVITEM\tNAME\nINVITEM\tTea\nCUST\tSecret','!CUST\tEMAIL\nCUST\tSecret','!INVITEM\tNAME\tNAME\nINVITEM\tA\tB'
  ]) assert.throws(()=>read(invalid),e=>e.message.length>4 && !/Secret|Private/i.test(e.message),invalid);
});

test('pasted spreadsheet columns preserve commas and support unequal list lengths',()=>{
  assert.deepEqual(read('Customer\tItem\r\nRetail:East, Unit 1\tSyrups:Apple\r\n\tBags:Decaf\r\n'),
    {customers:['Retail:East, Unit 1'],items:['Bags:Decaf','Syrups:Apple']});
  assert.throws(()=>read('Customer\tItem\nShop\t=123'));
});

test('single names from QuickBooks keep existing item names and exact parent paths',()=>{
  const before=['Produce:Blueberry','Syrups:Lemon'];
  const result=lists.extendItems(before,'Bakery:Muffins:Blueberry\r\nSyrups:Lemon\nBakery:Muffins:Blueberry');
  assert.equal(result.added,1);
  assert.deepEqual(Array.from(result.items),['Bakery:Muffins:Blueberry',...before]);
  assert.equal(lists.extendItems(result.items,'Bakery:Muffins:Blueberry').added,0);
  assert.deepEqual(before,['Produce:Blueberry','Syrups:Lemon']);
});
test('names containing commas and inch marks survive one-column paste and verified additions',()=>{
  const name='Bakery:4" Muffin, Blueberry';
  assert.equal(lists.parse('Item\n'+name,true).items[0],name);
  assert.equal(lists.extendItems([],name).items[0],name);
  assert.equal(lists.parse('Customer,Item\nOffice,Pastry',true).customers[0],'Office');
});
test('a bad addition never replaces an existing name or adds a partial list',()=>{
  const before=['Bakery:Apple'];
  for(const text of ['item\nCake','Cake\nBakery: apple','Tea\n=Formula','A::B','', 'Shop\tCake','!CUST\tNAME','abc\n'.repeat(501)]) {
    assert.throws(()=>lists.extendItems(before,text));
    assert.deepEqual(before,['Bakery:Apple']);
  }
});
