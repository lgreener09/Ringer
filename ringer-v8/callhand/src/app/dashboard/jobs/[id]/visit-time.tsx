"use client";

import { useState } from "react";
import { clock, outsideHours, type Hours } from "./shop-time";

const times = Array.from({length:96}, (_,i) =>
  String(Math.floor(i/4)).padStart(2,"0") + ":" + String(i%4*15).padStart(2,"0"));

export function VisitTime(props:{day:string; time:string; zone:string; hours:Hours; duration:number}) {
  const [day,setDay] = useState(props.day);
  const [time,setTime] = useState(props.time);
  const options = time && !times.includes(time) ? [...times,time].sort() : times;
  const outside = day && time && outsideHours(day,time,props.duration,props.hours);
  return <>
    <div className="field-grid">
      <div>
        <label htmlFor="date">Date</label>
        <input id="date" name="date" type="date" required value={day} onChange={e=>setDay(e.target.value)} />
      </div>
      <div>
        <label htmlFor="time">Start time ({props.zone})</label>
        <select id="time" name="time" required value={time} onChange={e=>setTime(e.target.value)}>
          <option value="">Choose a time</option>
          {["AM","PM"].map(period=><optgroup key={period} label={period}>
            {options.filter(t=>clock(t).endsWith(period)).map(t=><option key={t} value={t}>{clock(t)}</option>)}
          </optgroup>)}
        </select>
      </div>
    </div>
    {outside && <div className="alert-box info" role="alert">
      <strong>This visit falls outside shop hours.</strong>
      <label key={day+time} style={{display:"flex",gap:8,alignItems:"center"}}>
        <input type="checkbox" required name="after_hours" value={day+"T"+time} />
        Schedule the {clock(time)} visit anyway
      </label>
    </div>}
  </>;
}
