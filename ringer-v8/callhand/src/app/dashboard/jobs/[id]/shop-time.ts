export type Hours = Record<string, [string, string] | null>;

export function clock(value: string) {
  const h = Number(value.slice(0,2));
  return (h % 12 || 12) + ":" + value.slice(3,5) + (h < 12 ? " AM" : " PM");
}

export function outsideHours(date:string,time:string,duration:number,hours:Hours) {
  const day = ["sun","mon","tue","wed","thu","fri","sat"][new Date(date + "T12:00:00Z").getUTCDay()];
  const window = hours[day];
  const minutes = (value:string) => Number(value.slice(0,2))*60 + Number(value.slice(3,5));
  return !window || minutes(time) < minutes(window[0]) || minutes(time)+duration > minutes(window[1]);
}
