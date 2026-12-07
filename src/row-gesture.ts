export function waitForRowHold(action:()=>void){
 return setTimeout(action,520);
}

export function rowMovement(dx:number,dy:number){
 if(Math.hypot(dx,dy)<8)return 'pending';
 return dx<0&&-dx>=1.4*Math.abs(dy)?'swipe':'cancel';
}

export const rowSwipeRevealDistance=36;
