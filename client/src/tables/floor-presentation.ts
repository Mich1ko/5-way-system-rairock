import { RAIROCK_FLOOR, RAIROCK_SKETCH_TABLES } from '../../../rairock-floor-plan.js';

type TableGeometry = { name: string; x: number; y: number; w: number; h: number };

// Adapt centres to the screen while keeping furniture in proportion and saved
// coordinates in the owner's editable floor plan.
export function floorPresentation(width: number, height: number) {
  const portrait = height > width || width < 700;
  const scale = Math.min(width / (portrait ? 1250 : 1900), height / (portrait ? 1120 : 820));
  const anchors = portrait
    ? [[0,0], [112,.08], [272,.23], [350,.31], [480,.41], [720,.53], [960,.65], [1120,1]]
    : height < 300
      ? [[0,0], [112,.10], [272,.29], [350,.40], [480,.48], [720,.69], [960,.90], [1120,1]]
      : [[0,0], [112,.10], [272,.29], [350,.40], [480,.52], [720,.70], [960,.88], [1120,1]];
  const mapY = (value: number) => {
    const upper = Math.max(1, anchors.findIndex(([source]) => source >= value));
    const [a,b] = value > 1120 ? anchors.slice(-2) : [anchors[upper-1], anchors[upper]];
    return (a[1] + (value-a[0])/(b[0]-a[0])*(b[1]-a[1]))*height;
  };
  const project = (t: TableGeometry) => {
    let cx = (t.x+t.w/2)/RAIROCK_FLOOR.width*width, cy = mapY(t.y+t.h/2);
    const number = Number(t.name.match(/^Table (\d+)$/)?.[1]);
    const seed = RAIROCK_SKETCH_TABLES.find(s => s.name === t.name);
    const dx = seed ? (t.x+t.w/2-seed.x-seed.w/2)/RAIROCK_FLOOR.width*width : 0;
    const dy = seed ? (t.y+t.h/2-seed.y-seed.h/2)/RAIROCK_FLOOR.height*height : 0;
    if (number >= 4 && number <= 6) {
      cx = (portrait ? .30+(number-4)*.20 : .28+(number-4)*.29)*width+dx;
      cy = (portrait ? .18 : .19)*height+dy;
    } else if (number >= 14 && number <= 25) {
      const column = (number-14)%6, row = Math.floor((number-14)/6);
      cx = (portrait ? .29+column*.13 : .625+column*.065)*width+dx;
      cy = (portrait ? [.78,.92][row] : [.52,.88][row])*height+dy;
    } else if (portrait && seed && number >= 4) {
      const column = (seed.x+seed.w/2-500)/200;
      cx = (.30+column*.20)*width+dx;
    }
    return { cx, cy };
  };
  return {
    width, height, scale, portrait, project,
    tent: { x: 8, y: 8, right: width*.18, bottom: mapY(350) },
    cashier: { x: 8, y: mapY(645), w: width*.18-8, h: height-8-mapY(645) },
    divider: { x: width*.22, y: mapY(350), end: width-8 },
  };
}
