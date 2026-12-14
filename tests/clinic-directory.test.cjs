const assert=require('node:assert/strict')
const fs=require('node:fs')
const vm=require('node:vm')
const src=fs.readFileSync('request-dashboard.js','utf8')
const elements={}
const $=id=>elements[id]??={value:'',disabled:false,style:{setProperty(){}},focus(){},
  options:[],insertBefore(option){this.options.push(option)},addEventListener(k,f){this[k]=f}}
const ctx={window:{ClinicAccess:{restore:()=>new Promise(()=>{})}},document:$('document'),$,db:{},
  Option:function(name,value){this.name=name;this.value=value},CLINICS:{},scanReleaseEntry:false,
  linkedClinic:null,DrParser:{setClinics(){}},URL,URLSearchParams,AbortController,setTimeout,clearTimeout,
  fetch:async()=>{throw Error('offline')}}
vm.createContext(ctx)
vm.runInContext(fs.readFileSync('config.js','utf8'),ctx)
vm.runInContext(src.slice(src.indexOf('let creatingClerk'),src.indexOf('function updateSelectedAuditButton'))+
  src.slice(src.indexOf('async function startClinicAccess'),src.indexOf('db.auth.onAuthStateChange')),ctx)
;(async()=>{
 await ctx.document.DOMContentLoaded()
 assert.equal($('retryDirectory').hidden,false)
 ctx.fetch=async()=>({ok:true,json:async()=>[{id:'one',name:'Test'}]})
 void $('retryDirectory').click()
 await new Promise(resolve=>setImmediate(resolve))
 assert.equal($('clerkClinic').options[0].value,'one')
 assert.equal($('clinicPasswordSubmit').disabled,false)
 assert.equal($('toggleClerkAccount').disabled,false)
 $('toggleClerkAccount').click()
 assert.equal($('newClinicOption').hidden,false)
 $('clerkClinic').value='new'
 $('clerkClinic').change()
 assert.equal($('newClinicFields').disabled,false)
 $('toggleClerkAccount').click()
 assert.equal($('newClinicFields').disabled,true)
 console.log('Directory retry, stalled session, signup and login toggle passed')
})()
