// Material Symbols icons (Google, outlined, weight 400), Apache 2.0 license.
// https://fonts.google.com/icons — paths copied from the npm package
// @material-symbols/svg-400, so they work offline with no dependency.

const PATHS: Record<string, string> = {
  pencil: 'M180-180h44l472-471-44-44-472 471v44Zm-60 60v-128l575-574q8-8 19-12.5t23-4.5q11 0 22 4.5t20 12.5l44 44q9 9 13 20t4 22q0 11-4.5 22.5T823-694L248-120H120Zm659-617-41-41 41 41Zm-105 64-22-22 44 44-22-22Z', // edit
  eraser: 'M678-220h203v60H618l60-60Zm-499 60-81-84q-18-17-17.5-41.5T97-327l458-498q16-17 40.57-17 24.56 0 41.43 17l205 215q17 17 18 42t-16 42L503-160H179Zm301-60 324-352-207-217-455 503 64 66h274Zm0-260Z', // ink_eraser
  fill: 'm255-917 43-43 347.69 347.69Q669-589 669-555.37q0 33.62-23 56.37L468-321q-23 23-54 23t-54-23L182-499q-23-22.77-23-56.44 0-33.66 23-56.44L371-801 255-917Zm159 159L215-559h398L414-758Zm287 455.85Q680-323.3 680-353q0-17.35 8-37.17Q696-410 710-431q8-13 19.5-28t22.5-28q11 13 22.5 28t19.5 28q14 21 22 40.83 8 19.82 8 37.17 0 29.7-21.21 50.85-21.21 21.15-51 21.15T701-302.15ZM80 1v-121h800V1H80Z', // format_color_fill
  picker: 'M120-120v-168l377-377-72-72 41-41 92 92 142-142q5-5 11-8t12-3q6 0 12 3t12 8l81 81q5 6 8 12t3 12q0 6-3 12t-8 11L686-558l92 92-41 41-72-72-377 377H120Zm60-60h87l355-355-87-87-355 355v87Zm463-420 124-124-43-43-124 124 43 43Zm0 0-43-43 43 43Z', // colorize
  line: 'M768.47-80Q722-80 689-112.67q-33-32.66-33-79.33 0-15.05 3.5-29.02Q663-235 670-247L247-671q-12 7-25.98 11-13.97 4-29.02 4-46 0-79-33t-33-79q0-46 32.53-79t79-33Q238-880 271-847.33q33 32.66 33 79.33 0 15.05-4 29.03Q296-725 289-713l423 424q12-7 26-11t30-4q46.67 0 79.33 32.53 32.67 32.53 32.67 79T847.47-113q-32.53 33-79 33Z', // diagonal_line
  rect: 'M120-120v-720h720v720H120Zm60-60h600v-600H180v600Zm0 0v-600 600Z', // square
  rectFill: 'M120-120v-720h720v720H120Z', // square-fill
  select: 'M180-180v60q-24.75 0-42.37-17.63Q120-155.25 120-180h60Zm-60-105v-60h60v60h-60Zm0-165v-60h60v60h-60Zm0-165v-60h60v60h-60Zm60-165h-60q0-24.75 17.63-42.38Q155.25-840 180-840v60Zm105 660v-60h60v60h-60Zm0-660v-60h60v60h-60Zm165 660v-60h60v60h-60Zm0-660v-60h60v60h-60Zm165 660v-60h60v60h-60Zm0-660v-60h60v60h-60Zm165 600h60q0 24.75-17.62 42.37Q804.75-120 780-120v-60Zm0-105v-60h60v60h-60Zm0-165v-60h60v60h-60Zm0-165v-60h60v60h-60Zm0-165v-60q24.75 0 42.38 17.62Q840-804.75 840-780h-60Z', // select
  origin: 'M430.5-430.59q-20.5-20.59-20.5-49.5t20.59-49.41q20.59-20.5 49.5-20.5t49.41 20.59q20.5 20.59 20.5 49.5t-20.59 49.41q-20.59 20.5-49.5 20.5t-49.41-20.59ZM450-640v-200h60v200h-60Zm0 520v-200h60v200h-60Zm190-330v-60h200v60H640Zm-520 0v-60h200v60H120Z', // point_scan
  box: 'M120-120v-720h720v720H120Zm60-60h600v-600H180v600Zm60-60v-240h480v240H240Z', // a box inside its tile (custom)
  undo: 'M259-200v-60h310q70 0 120.5-46.5T740-422q0-69-50.5-115.5T569-584H274l114 114-42 42-186-186 186-186 42 42-114 114h294q95 0 163.5 64T800-422q0 94-68.5 158T568-200H259Z', // undo
  grid: 'M180-120q-24 0-42-18t-18-42v-600q0-24 18-42t42-18h600q24 0 42 18t18 42v600q0 24-18 42t-42 18H180Zm0-60h160v-160H180v160Zm220 0h160v-160H400v160Zm220 0h160v-160H620v160ZM180-400h160v-160H180v160Zm220 0h160v-160H400v160Zm220 0h160v-160H620v160ZM180-620h160v-160H180v160Zm220 0h160v-160H400v160Zm220 0h160v-160H620v160Z', // grid_on
  snap: 'M120-840h240v120H120v-120Zm480 0h240v120H600v-120ZM120-680h240v200q0 50 35 85t85 35q50 0 85-35t35-85v-200h240v200q0 150-105 255T480-120q-150 0-255-105T120-480v-200Z', // a magnet (custom)
  code: 'M320-242 80-482l242-242 43 43-199 199 197 197-43 43Zm318 2-43-43 199-199-197-197 43-43 240 240-242 242Z', // code
  fit: 'M820-610v-130H690v-60h130q24 0 42 18t18 42v130h-60Zm-740 0v-130q0-24 18-42t42-18h130v60H140v130H80Zm610 450v-60h130v-130h60v130q0 24-18 42t-42 18H690Zm-550 0q-24 0-42-18t-18-42v-130h60v130h130v60H140Zm60-120v-400h560v400H200Zm60-60h440v-280H260v280Zm0 0v-280 280Z', // fit_screen
  actor: 'M480-481q-66 0-108-42t-42-108q0-66 42-108t108-42q66 0 108 42t42 108q0 66-42 108t-108 42ZM160-160v-94q0-38 19-65t49-41q67-30 128.5-45T480-420q62 0 123 15.5t127.5 44.5q31 14 50 41t19 65v94H160Zm60-60h520v-34q0-16-9.5-30.5T707-306q-64-31-117-42.5T480-360q-57 0-111 11.5T252-306q-14 7-23 21.5t-9 30.5v34Zm260-321q39 0 64.5-25.5T570-631q0-39-25.5-64.5T480-721q-39 0-64.5 25.5T390-631q0 39 25.5 64.5T480-541Zm0-90Zm0 411Z', // person
  map: 'm612-120-264-93-178 69q-17 8-33.5-1.5T120-174v-558q0-13 7.5-23t19.5-15l201-70 264 92 177-69q17-7 33.5 2.5T840-786v565q0 11-7.5 19T814-189l-202 69Zm-34-75v-505l-196-66v505l196 66Zm60 0 142-47v-509l-142 51v505Zm-458-17 142-54v-505l-142 47v512Zm458-488v505-505Zm-316-66v505-505Z', // map
  move: 'M480-80 317-243l44-44 89 89v-189h60v189l89-89 44 44L480-80ZM238-322 80-480l159-159 44 44-85 85h189v60H198l84 84-44 44Zm484 0-44-44 84-84H574v-60h188l-84-84 44-44 158 158-158 158ZM450-574v-188l-84 84-44-44 158-158 158 158-44 44-84-84v188h-60Z', // open_with
  frames: 'M320-120v-520h520v520H320Zm60-60h400v-400H380v400ZM120-320v-520h520v100h-60v-40H180v400h140v60H120Z', // stacked frames (custom)
  play: 'M320-200v-560l440 280-440 280Z', // play_arrow
  volume: 'M200-160v-200h120v200H200Zm220 0v-400h120v400H420Zm220 0v-640h120v640H640Z', // signal_cellular_alt: louder to the right
  stop: 'M240-240v-480h480v480H240Z', // stop (filled)
  loop: 'M280-80 120-240l160-160 42 42-88 88h486v-160h60v220H234l88 88-42 42Zm-80-450v-220h526l-88-88 42-42 160 160-160 160-42-42 88-88H260v160h-60Z', // repeat
  record: 'M480-280a200 200 0 1 1 0-400a200 200 0 1 1 0 400Z', // a filled circle (custom, like fiber_manual_record)
  pause: 'M525-200v-560h235v560H525Zm-325 0v-560h235v560H200Z', // pause
  step: 'M660-240v-480h80v480h-80Zm-440 0v-480l360 240-360 240Z', // skip_next
  add: 'M450-450H200v-60h250v-250h60v250h250v60H510v250h-60v-250Z', // add
  remove: 'M200-450v-60h560v60H200Z', // remove
  close: 'm249-207-42-42 231-231-231-231 42-42 231 231 231-231 42 42-231 231 231 231-42 42-231-231-231 231Z', // close
  copy: 'M300-200q-24 0-42-18t-18-42v-560q0-24 18-42t42-18h440q24 0 42 18t18 42v560q0 24-18 42t-42 18H300Zm0-60h440v-560H300v560ZM180-80q-24 0-42-18t-18-42v-620h60v620h500v60H180Zm120-180v-560 560Z', // content_copy
  trash: 'M261-120q-24 0-42-18t-18-42v-570h-41v-60h188v-30h264v30h188v60h-41v570q0 24-18 42t-42 18H261Zm438-630H261v570h438v-570ZM367-266h60v-399h-60v399Zm166 0h60v-399h-60v399ZM261-750v570-570Z', // delete
  more: 'M479.86-160q-24.86 0-42.36-17.64-17.5-17.63-17.5-42.5 0-24.86 17.64-42.36 17.63-17.5 42.5-17.5 24.86 0 42.36 17.64 17.5 17.63 17.5 42.5 0 24.86-17.64 42.36-17.63 17.5-42.5 17.5Zm0-260q-24.86 0-42.36-17.64-17.5-17.63-17.5-42.5 0-24.86 17.64-42.36 17.63-17.5 42.5-17.5 24.86 0 42.36 17.64 17.5 17.63 17.5 42.5 0 24.86-17.64 42.36-17.63 17.5-42.5 17.5Zm0-260q-24.86 0-42.36-17.64-17.5-17.63-17.5-42.5 0-24.86 17.64-42.36 17.63-17.5 42.5-17.5 24.86 0 42.36 17.64 17.5 17.63 17.5 42.5 0 24.86-17.64 42.36-17.63 17.5-42.5 17.5Z', // more_vert
  menu: 'M120-240v-60h720v60H120Zm0-210v-60h720v60H120Zm0-210v-60h720v60H120Z', // menu
  expand: 'M480-345 240-585l43-43 197 198 197-198 43 43-240 240Z', // expand_more
  boxes: 'M449.54-177.77 237.23-302.15q-13-8.43-20.42-21.64-7.42-13.21-7.42-28.44v-248.15q0-15.23 7.42-28.45 7.42-13.21 20.42-21.63l213.31-126q13.61-7.62 29.46-7.62 15.85 0 29.46 7.62l213.31 126q13 8.42 20.42 21.63 7.42 13.22 7.42 28.45v248.15q0 15.23-7.49 28.44t-21.35 21.64L507.23-177.77q-13.94 8-29.01 8-15.07 0-28.68-8Zm7.77-48.61v-237.85L255.38-579.39v225.54q0 3.47 1.54 6.16t4.62 4.23l195.77 117.08Zm45.38 0 196.39-117.08q3.07-1.54 4.61-4.23 1.54-2.69 1.54-6.16v-225.54L502.69-464.23v237.85ZM100-687.92v-114.39q0-23.59 17.05-40.64T157.69-860h114.39v45.39H157.69q-5.38 0-8.84 3.46t-3.46 8.84v114.39H100ZM272.08-100H157.69q-23.59 0-40.64-17.05T100-157.69v-114.39h45.39v114.39q0 5.38 3.46 8.84t8.84 3.46h114.39V-100Zm415.84 0v-45.39h114.39q5.38 0 8.84-3.46t3.46-8.84v-114.39H860v114.39q0 23.59-17.05 40.64T802.31-100H687.92Zm126.69-587.92v-114.39q0-5.38-3.46-8.84t-8.84-3.46H687.92V-860h114.39q23.59 0 40.64 17.05T860-802.31v114.39h-45.39ZM480-504.77l202.31-116.92-196.16-112.46q-3.07-1.54-6.15-1.54-3.08 0-6.15 1.54L277.69-621.69 480-504.77Zm0 18.46Zm0-18.46Zm22.69 40.54Zm-45.38 0Z', // view_in_ar, weight 300: its many lines weigh as much as Info's stroke
  flipH:'M349-120H180q-24.75 0-42.37-17.63Q120-155.25 120-180v-600q0-24.75 17.63-42.38Q155.25-840 180-840h169v60H180v600h169v60Zm103 80v-880h60v880h-60Zm163-80v-60h60v60h-60Zm0-660v-60h60v60h-60Zm165 660v-60h60q0 25-17.62 42.5Q804.75-120 780-120Zm0-165v-60h60v60h-60Zm0-165v-60h60v60h-60Zm0-165v-60h60v60h-60Zm0-165v-60q24.75 0 42.38 17.62Q840-804.75 840-780h-60Z', // flip
}

// Drawn by hand as strokes (no matching outlined symbol path at hand).
const STROKES: Record<string, string> = {
  sync: 'M209.5-407.5A280 280 0 0 1 678-678M530-704 678-678 652-826M750.5-552.5A280 280 0 0 1 282-282M430-256 282-282 308-134',
  rotate: 'M480-200A280 280 0 1 1 760-480M650-590 760-480 870-590', // three quarters of a turn, clockwise
  goto: 'M300-660H660V-300M660-660 260-260', // an arrow up and to the right: go there
  links: 'M200-240Q240-720 720-720M620-820 720-720 620-620M140-240a60 60 0 1 0 120 0a60 60 0 1 0 -120 0', // an arrow bending from a ring: a link
  search: 'M400-340a220 220 0 1 1 0-440a220 220 0 1 1 0 440M556-404 780-180', // a magnifying glass
  imageOff: 'M290-750H810V-300M670-210H150V-650M150-330l180-180 170 170M620-390l80-80 110 110M650-600h0M110-850l740 740', // a picture crossed out
  info: 'M480-120a360 360 0 1 0 0-720a360 360 0 1 0 0 720M480-450v160M480-630v4', // a circled i
  restart: 'M480-200A280 280 0 1 0 200-480M310-590 200-480 90-590', // rotate, the other way round: back to the start
  up: 'M480-200V-740M280-540 480-740 680-540', // an arrow up: a layer over the next
  down: 'M480-760V-220M280-420 480-220 680-420', // an arrow down: a layer under the one before
  pointer: 'M146-814 814-546 514-446 414-146Z', // an arrowhead, its tip up and to the left: the Select tool
}

// Drawn by hand with more than one shape, in currentColor (some faint).
const SHAPES: Record<string, string> = {
  // A circle's outline, and a filled one: the Ellipse tool, and its outline or filled.
  ellipse: '<circle cx="480" cy="-480" r="330" fill="none" stroke="currentColor" stroke-width="60"/>',
  ellipseFill: '<circle cx="480" cy="-480" r="360" fill="currentColor"/>',
  // A cube: what is placed on the maps, actors and sprites.
  cube: '<path d="M480-840 790-662V-298L480-120 170-298V-662ZM170-662 480-484 790-662M480-484V-120" fill="none" stroke="currentColor" stroke-width="56" stroke-linejoin="round"/>',
  // The corners of a frame around a dot: the view goes to what is selected.
  focus: '<path d="M150-620V-810H340M620-810H810V-620M810-340V-150H620M340-150H150V-340" fill="none" stroke="currentColor" stroke-width="60"/><circle cx="480" cy="-480" r="110" fill="currentColor"/>',
  // A dashed axis between a shape and its mirror image.
  symmetry: '<path d="M480-880V-80" fill="none" stroke="currentColor" stroke-width="50" stroke-dasharray="90 70"/><path d="M370-720 130-260h240Z M590-720 830-260H590Z" fill="none" stroke="currentColor" stroke-width="50" stroke-linejoin="round"/>',
  // A vertical double arrow: the grip of a resizable bar (sidebar.ts).
  grip: '<path d="M480-820v680M300-640l180-180 180 180M300-320l180 180 180-180" fill="none" stroke="currentColor" stroke-width="56" stroke-linecap="round" stroke-linejoin="round"/>',
  // A die: a random sound.
  dice: '<rect x="150" y="-810" width="660" height="660" rx="120" fill="none" stroke="currentColor" stroke-width="60"/><circle cx="330" cy="-630" r="55" fill="currentColor"/><circle cx="630" cy="-630" r="55" fill="currentColor"/><circle cx="480" cy="-480" r="55" fill="currentColor"/><circle cx="330" cy="-330" r="55" fill="currentColor"/><circle cx="630" cy="-330" r="55" fill="currentColor"/>',
  // A broom, tilted, sweeping: Clear, every pixel taken away.
  sweep: '<g transform="rotate(40 480 -480)" fill="none" stroke="currentColor" stroke-width="60" stroke-linecap="round" stroke-linejoin="round"><path d="M480-900V-590M330-590H630V-470H330ZM330-470 290-110H670L630-470M430-370 415-110M530-370 545-110"/></g>',
  // A speaker and its sound, or crossed out: an instrument heard, or muted.
  speaker: '<path d="M160-380v-200h140l180-160v520L300-380Z" fill="currentColor"/><path d="M620-610q50 50 50 130t-50 130M720-700q90 80 90 220t-90 220" fill="none" stroke="currentColor" stroke-width="60" stroke-linecap="round"/>',
  speakerOff: '<path d="M160-380v-200h140l180-160v520L300-380Z" fill="currentColor"/><path d="M620-580l200 200M820-580l-200 200" fill="none" stroke="currentColor" stroke-width="60" stroke-linecap="round"/>',
  // The frame before, faint, behind the frame drawn: onion skin.
  onion: '<rect x="120" y="-840" width="460" height="460" rx="50" fill="currentColor" opacity=".35"/><rect x="380" y="-580" width="460" height="460" rx="50" fill="currentColor"/>',
}

export function icon(name: string): string {
  if (SHAPES[name]) {
    return `<svg viewBox="0 -960 960 960" width="22" height="22" aria-hidden="true">${SHAPES[name]}</svg>`
  }
  if (STROKES[name]) {
    return `<svg viewBox="0 -960 960 960" width="22" height="22" fill="none" stroke="currentColor" stroke-width="60" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${STROKES[name]}"/></svg>`
  }
  const rotate = name === 'flipV'
  const d = PATHS[rotate ? 'flipH' : name] ?? ''
  const style = rotate ? ' style="transform: rotate(90deg)"' : ''
  return `<svg viewBox="0 -960 960 960" width="22" height="22" fill="currentColor" aria-hidden="true"${style}><path d="${d}"/></svg>`
}
