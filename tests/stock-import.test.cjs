const assert = require("node:assert/strict");
const source = require("node:fs").readFileSync("stock-import.js","utf8");
const encode_cell = ({r,c}) => String.fromCharCode(65+c)+(r+1);
const read = new Function("XLSX", source.slice(source.indexOf("const headers"), source.indexOf("let version")) +
  source.slice(source.indexOf("function findHeaders"), source.indexOf("const getStock")) +
  "return readRows")({utils:{encode_cell,decode_range:()=>({s:{r:0,c:0},e:{r:3,c:9}})}});
function book(rows) {
  const sheet = {"!ref":"A1:J4", "!merges":[{s:{r:1,c:7}, e:{r:1,c:9}}]};
  rows.forEach((row,r)=>row.forEach((v,c)=>sheet[encode_cell({r,c})]=typeof v==="object"?v:{v}));
  return {Sheets:{Inventory:sheet}};
}
const report = book([["Monthly stock"],
  ["CATEGORY","DESCRIPTION","Item ID","Unit Price","Unit","Beg Bal","","Ending Balance"],
  ["","","","","","Qty","Total","Qty","Unit Price","Amount"],
  ["Supply","Pads",{v:12,w:"0012"},5,"PCS",90,450,{f:"F4-83",v:7},6,42]]);
assert.deepEqual(read(report),[{row:4,values:["0012","Pads","Supply","PCS","7","5"]}]);
delete report.Sheets.Inventory.H3;
assert.throws(()=>read(report),/Qty under Ending Balance/);
assert.equal(read(book([["Item code","Quantity"],["A",0]]))[0].values[4],"0");
assert.throws(()=>read(book([["Item ID","Qty","Qty"],["A",1,2]])),/Duplicate/);
const monthly=book([["Category","Description","Item ID","Unit Price","Unit"],
  ["","","","","","Beg Bal","","Ending Balance"],
  ["","","","","","Qty","Total","Qty","Unit Price","Amount"],
  ["Supply","Pads","0012",5,"PCS",90,450,{f:"F4-83",v:7},5,35]]);
monthly.Sheets.REPORT=monthly.Sheets.Inventory;
delete monthly.Sheets.Inventory;
monthly.Sheets.SUMMARY={};
monthly.SheetNames=["SUMMARY","REPORT"];
assert.deepEqual(read(monthly)[0].values,["0012","Pads","Supply","PCS","7","5"]);
const combine=new Function(source.slice(source.indexOf("const headers"), source.indexOf("let version"))+
  source.slice(source.indexOf("function combineReportLots"),source.indexOf("function buildPlan"))+
  "return combineReportLots")();
const lot=(row,price,name="Pads")=>({row,values:["0012",name,"Supply","PCS","3",price]});
assert.deepEqual(combine([lot(4,"5"),lot(5,"7")])[0].values.slice(4),["6","6"]);
assert.throws(()=>combine([lot(4,"5"),lot(5,"7","Other")]),/conflicting/);
const plan=new Function("normalizeStock",source.slice(source.indexOf("const headers"),source.indexOf("let version"))+
  source.slice(source.indexOf("function buildPlan"),source.indexOf("const getStock"))+
  "return buildPlan")(row=>row);
const existing={item_id:"0012",name:"Pads",unit:"PCS",balance:8,price:2};
const additions=plan([lot(4,"5"),lot(5,"7"),lot(6,"9","Other")],[existing],true);
assert.deepEqual(additions.map(line=>[line.action,line.unitPrice]),[["Create",5],["Create",7],["Create",9]]);
assert.equal(plan([lot(4,"5")],[existing])[0].action,"Replace");
assert.throws(()=>plan([lot(4,"5")],[existing,existing]),/Multiple items/);
assert.throws(()=>plan([lot(4,"5"),lot(5,"7")],[]),/Repeated code/);
console.log("Excel header, duplicate item and monthly report tests passed");
