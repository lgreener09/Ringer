// Run with Node 24 from the app root. No customers, payments or live keys.
const event = "ringer_overage_minutes_v1";
async function configure(s, plans, apply=false) {
  const result={STRIPE_METER_EVENT_NAME:event};
  let meter;
  for await(const item of s.billing.meters.list({limit:100})){
    if(item.event_name===event){meter=item;break;}
  }
  if(!meter && apply) meter=await s.billing.meters.create({
    display_name:"RINGER extra minutes",event_name:event,default_aggregation:{formula:"sum"},
    customer_mapping:{type:"by_id",event_payload_key:"stripe_customer_id"},
    value_settings:{event_payload_key:"value"}
  },{idempotencyKey:event});
  if(meter && (meter.livemode!==false || meter.status!=="active" || meter.default_aggregation.formula!=="sum" ||
     meter.event_time_window || meter.value_settings.event_payload_key!=="value" ||
     meter.customer_mapping.event_payload_key!=="stripe_customer_id"))throw Error("Meter mismatch");
  for(const plan of Object.values(plans)){
    for(const extra of [false,true]){
      if(extra && plan.overagePerMinuteCad===null)continue;
      const label=plan.id.toUpperCase()+(extra?"_OVERAGE":"");
      const lookup="ringer_cad_"+label.toLowerCase()+"_v1";
      const cents=Math.round(100*(extra?plan.overagePerMinuteCad:plan.priceCad));
      const usage=extra?"metered":"licensed";
      let [price]= (await s.prices.list({lookup_keys:[lookup],limit:1})).data;
      if(!price && apply)price=await s.prices.create({
        lookup_key:lookup, currency:"cad", unit_amount:cents,tax_behavior:"exclusive",
        product_data:{name:"RINGER "+plan.name+(extra?" extra minutes":"")},
        recurring:{interval:"month",usage_type:usage,...(extra?{meter:meter.id}:{})}
      },{idempotencyKey:lookup});
      if(price && (!price.active || price.livemode!==false || price.currency!=="cad" ||
          price.unit_amount!==cents || price.recurring?.interval!=="month" || price.recurring.interval_count!==1 ||
          price.recurring.usage_type!==usage || price.transform_quantity || price.tax_behavior!=="exclusive" ||
          (extra && (!meter || price.recurring.meter!==meter.id))))throw Error("Price mismatch");
      result["STRIPE_PRICE_"+label]=price?.id??"missing";
    }
  }
  return {...result, meter:meter?.id??"missing"};
}
function testKey(key){
  if(!/^([sr]k)_test_[a-zA-Z0-9]+$/.test(key??""))throw Error("Sandbox credential required");
  return key;
}
module.exports={configure,testKey};
if(require.main===module){
  (async()=>{
    const Stripe=require("stripe");
    const client=new Stripe(testKey(process.env.STRIPE_SECRET_KEY));
    const {PLANS}=await import("../src/lib/plans.ts");
    const result=await configure(client,PLANS,process.argv[2]==="--apply");
    console.log(JSON.stringify(result,null,2));
  })().catch(()=>{console.error("Sandbox setup incomplete. Check test credentials, permissions and existing catalog.");process.exitCode=1});
}
