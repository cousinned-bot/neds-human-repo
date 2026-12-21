// Symmetric landmark fields in a downward-positive frame. Coordinates are
// relative to the eye midpoint in x and the skull centre in z. The same
// falloffs drive the editor sliders, portrait pins and reference builds.
import { fade, gauss } from './geom.mjs';

// A handful of depths from a profile study, in the units of the portrait.
// A depth field is continuous through the eye, lid and mouth surfaces.
// The back of the skull gains volume below the ear, tapering away at the neck.
export function profileDepth(knots,eye,nose,mouth,chin,y,w){
  if(!knots)return 0;
  const [brow,bridge,tip,lip,jaw,nape]=knots;
  // Wide, overlapping transitions keep a sharp bend in a guide photo
  // from becoming a ridge across the entire cheek.
  const ridge=brow+(bridge-brow)*fade(eye-21,eye+26,y)+
    (tip-bridge)*fade(eye-1,nose+8,y)+(lip-tip)*fade(nose-14,mouth+9,y)+
    (jaw-lip)*fade(mouth-5,chin-4,y);
  return ridge*fade(12,71,w)*fade(eye-94,eye-30,y)*fade(chin+18,chin-3,y)-
    nape*fade(-9,-61,w)*gauss((y-eye-31)/46)*fade(chin+2,chin-27,y);
}

export function faceRegions(d,y,w,nose,mouth,chin){
  const front=fade(22,63,w);
  const nostril=gauss((y-nose+3)/12)*gauss(d/17)*front;
  const bridge=gauss((y-nose+16)/25)*gauss(d/11)*front;
  const lips=gauss((y-mouth)/11)*gauss((Math.abs(d)-11)/20)*front;
  const jawline=gauss((y-chin+24)/39)*fade(-9,45,w);
  return {front,nostril,bridge,lips,jawline};
}
export function proportions(d,regions,noseWidth,noseDepth,mouthWidth,jaw){
  const {nostril,bridge,lips,jawline}=regions;
  return [d*((noseWidth-1)*nostril+(mouthWidth-1)*lips+jaw*jawline),
    noseDepth*(.39*bridge+.61*nostril)];
}
