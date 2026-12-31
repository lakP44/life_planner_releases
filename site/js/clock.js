import { formatRange, MINUTES_PER_DAY } from "./schedule.js";

const SVG_NAMESPACE = "http://www.w3.org/2000/svg";
const CENTER = 320;
const INNER_RADIUS = 132;
const OUTER_RADIUS = 260;
const LABEL_RADIUS = (INNER_RADIUS + OUTER_RADIUS) / 2;
const LABEL_PADDING = 3;
const labelSegmenter = typeof Intl.Segmenter === "function"
  ? new Intl.Segmenter("ko", { granularity: "grapheme" }) : null;

function svgElement(tag, attributes) {
  const element = document.createElementNS(SVG_NAMESPACE, tag);
  for (const [name, value] of Object.entries(attributes)) element.setAttribute(name, value);
  return element;
}

function pointAt(minute, radius) {
  const angle = minute / MINUTES_PER_DAY * Math.PI * 2;
  return [CENTER + Math.sin(angle) * radius, CENTER - Math.cos(angle) * radius].map(value => value.toFixed(3));
}

function arcTo(start, end, radius) {
  const length = Math.abs(end - start);
  const direction = end > start ? 1 : 0;
  if (length === MINUTES_PER_DAY) {
    const opposite = (start + end) / 2;
    return `${arcTo(start, opposite, radius)} ${arcTo(opposite, end, radius)}`;
  }
  return `A ${radius} ${radius} 0 ${length > MINUTES_PER_DAY / 2 ? 1 : 0} ${direction} ${pointAt(end, radius).join(" ")}`;
}

function sectorPath(start, end) {
  return `M ${pointAt(start, OUTER_RADIUS).join(" ")} ${arcTo(start, end, OUTER_RADIUS)} ` +
    `L ${pointAt(end, INNER_RADIUS).join(" ")} ${arcTo(end, start, INNER_RADIUS)} Z`;
}

function drawTicks(parent) {
  for (let minute = 0; minute < MINUTES_PER_DAY; minute += 30) {
    const hourMark = minute % 60 === 0;
    const [x1, y1] = pointAt(minute, hourMark ? 267 : 273);
    const [x2, y2] = pointAt(minute, 280);
    parent.append(svgElement("line", { x1, y1, x2, y2, class: `dial-tick${hourMark ? " dial-tick-major" : ""}` }));
    if (hourMark) {
      const [x, y] = pointAt(minute, 304);
      const label = svgElement("text", {
        x, y, "text-anchor": "middle", "dominant-baseline": "central",
        class: `dial-hour${minute % 360 === 0 ? " dial-hour-cardinal" : ""}`,
      });
      label.textContent = String(minute / 60).padStart(2, "0");
      parent.append(label);
    }
  }
}

function labelColor(hex) {
  const channels = hex.slice(1).match(/../g).map(channel => Number.parseInt(channel, 16) / 255);
  const [red, green, blue] = channels.map(channel => channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4);
  return red * 0.2126 + green * 0.7152 + blue * 0.0722 > 0.179 ? "#000" : "#fff";
}

function wrapLabel(characters, maxWidth, maxLines, measure) {
  const lines = [];
  let start = 0;
  while (start < characters.length && lines.length < maxLines) {
    let end = start;
    let wordBreak = start;
    let line = "";
    while (end < characters.length && measure(line + characters[end]) <= maxWidth) {
      if (characters[end] === " ") wordBreak = end;
      line += characters[end++];
    }
    if (end === start) return null;
    if (end < characters.length && wordBreak > start) end = wordBreak;
    lines.push(characters.slice(start, end).join("").trimEnd());
    start = characters[end] === " " ? end + 1 : end;
  }
  return start === characters.length ? lines : null;
}

// Fit the entire text box between the sector's two edges and both circles.
function labelSpace(halfHeight, tangent, radial) {
  const edge = halfHeight + LABEL_PADDING;
  if (radial) {
    const inside = Math.max(INNER_RADIUS, edge / tangent);
    const outside = Math.sqrt(OUTER_RADIUS ** 2 - edge ** 2);
    return { radius: (inside + outside) / 2, width: outside - inside - 2 * LABEL_PADDING };
  }
  const outside = LABEL_RADIUS + edge;
  const halfWidth = Math.min((LABEL_RADIUS - edge) * tangent, Math.sqrt(OUTER_RADIUS ** 2 - outside ** 2));
  return { radius: LABEL_RADIUS, width: 2 * (halfWidth - LABEL_PADDING) };
}

export function layoutDialLabel(entry, measureText) {
  const duration = entry.end - entry.start;
  if (duration < 20) return null;
  const name = entry.activity.trim().replace(/\s+/g, " ");
  const characters = labelSegmenter ? Array.from(labelSegmenter.segment(name), item => item.segment) : Array.from(name);
  const halfAngle = duration / MINUTES_PER_DAY * Math.PI;
  const tangent = halfAngle < Math.PI / 2 ? Math.tan(halfAngle) : Infinity;
  for (const size of [20, 17]) {
    const lineHeight = size + 1;
    const measure = text => measureText(text, size);
    for (const maxLines of [1, 2, 3]) {
      const halfHeight = (size + (maxLines - 1) * lineHeight) / 2;
      for (const radial of [false, true]) {
        const { radius, width } = labelSpace(halfHeight, tangent, radial);
        if (width <= 0) continue;
        const lines = wrapLabel(characters, width, maxLines, measure);
        if (lines) return { lines, lineHeight, size, radius, radial };
      }
    }
  }
  return null;
}

function placeLabel(entry, measureText) {
  const layout = layoutDialLabel(entry, measureText);
  if (!layout) return null;
  const middle = entry.free && entry.start === 0 && entry.end === MINUTES_PER_DAY ? 270 : (entry.start + entry.end) / 2;
  const [x, y] = pointAt(middle, layout.radius);
  const angle = middle / MINUTES_PER_DAY * 360 - (layout.radial ? 90 : 0);
  return { ...layout, x, y, rotation: (angle + 270) % 180 - 90 };
}

function drawLabel(entry, measureText) {
  const place = placeLabel(entry, measureText);
  if (!place) return null;
  const { lines, lineHeight, size, x, y, rotation } = place;
  const label = svgElement("text", {
    class: "dial-label", "font-size": size, "text-anchor": "middle", "dominant-baseline": "central",
    transform: `rotate(${rotation} ${x} ${y})`,
  });
  if (entry.color) {
    label.style.setProperty("--label-color", labelColor(entry.color));
    label.style.setProperty("--label-background", entry.color);
  }
  for (const [index, line] of lines.entries()) {
    const row = svgElement("tspan", { x, y: Number(y) + (index - (lines.length - 1) / 2) * lineHeight });
    row.textContent = line;
    label.append(row);
  }
  return label;
}

export function createDial(onSelect) {
  const layer = document.getElementById("clock-segments");
  const labelLayer = document.getElementById("clock-labels");
  const hand = document.getElementById("clock-hand");
  const font = getComputedStyle(labelLayer).fontFamily;
  const textContext = document.createElement("canvas").getContext("2d");
  drawTicks(document.getElementById("clock-ticks"));
  let segments = [];
  let activeStart = null;
  let activeNode = null;

  function select(event) {
    const group = event.target.closest(".dial-segment");
    if (!group) return;
    if (event.type === "keydown") {
      if (event.key !== "Enter" && event.key !== " ") return;
      event.preventDefault();
    }
    onSelect(segments[Number(group.dataset.index)]);
  }
  layer.addEventListener("click", select);
  layer.addEventListener("keydown", select);

  function measureText(text, size) {
    if (!textContext) return Array.from(text).length * size;
    textContext.font = `700 ${size}px ${font}`;
    return textContext.measureText(text).width;
  }

  function paint(entries) {
    segments = entries;
    activeStart = null;
    activeNode = null;
    layer.replaceChildren(...entries.map((entry, index) => {
      const group = svgElement("g", {
        class: "dial-segment", role: "button", tabindex: "0", "data-index": index, "data-start": entry.start,
        "aria-label": `${formatRange(entry)} ${entry.activity}`,
      });
      if (entry.color) group.style.setProperty("--activity-color", entry.color);
      group.style.setProperty("--segment-stroke", String(Math.min(2.6, (entry.end - entry.start) * 0.42)));
      const title = svgElement("title", {});
      title.textContent = `${formatRange(entry)} ${entry.activity}`;
      const inside = INNER_RADIUS + 4;
      group.append(title, svgElement("path", { class: "segment-fill", d: sectorPath(entry.start, entry.end), "fill-rule": "evenodd" }),
        svgElement("path", {
          class: "segment-accent", d: `M ${pointAt(entry.start, inside).join(" ")} ${arcTo(entry.start, entry.end, inside)}`,
        }));
      return group;
    }));
    labelLayer.replaceChildren(...entries.map(entry => drawLabel(entry, measureText)).filter(Boolean));
  }

  let handShown = false;
  let lastTransform = "";
  function update(minute, currentStart) {
    if (!handShown) {
      hand.removeAttribute("hidden");
      handShown = true;
    }
    const transform = `rotate(${(minute / MINUTES_PER_DAY * 360).toFixed(2)} ${CENTER} ${CENTER})`;
    if (transform !== lastTransform) {
      lastTransform = transform;
      hand.setAttribute("transform", transform);
    }
    if (activeStart === currentStart) return;
    activeNode?.removeAttribute("data-current");
    activeNode?.removeAttribute("aria-current");
    activeStart = currentStart;
    activeNode = currentStart === null ? null : layer.querySelector(`[data-start="${currentStart}"]`);
    activeNode?.setAttribute("data-current", "");
    activeNode?.setAttribute("aria-current", "true");
  }

  return { paint, update };
}

// A picture of one day to save or send. It keeps the light colors so that it prints well.
export function drawPoster(canvas, { title, subtitle, segments }) {
  const scale = 1.6;
  const font = getComputedStyle(document.body).fontFamily;
  const context = canvas.getContext("2d");
  canvas.width = 1080;
  canvas.height = 1240;
  context.fillStyle = "#fff";
  context.fillRect(0, 0, canvas.width, canvas.height);
  context.textAlign = "center";
  context.textBaseline = "middle";
  context.fillStyle = "#1c2534";
  context.font = `700 54px ${font}`;
  context.fillText(title, canvas.width / 2, 78);
  context.fillStyle = "#526071";
  context.font = `500 30px ${font}`;
  context.fillText(subtitle, canvas.width / 2, 134, canvas.width - 80);

  context.translate((canvas.width - 2 * CENTER * scale) / 2, 178);
  context.scale(scale, scale);
  context.fillStyle = "#f1f3f6";
  context.beginPath();
  context.arc(CENTER, CENTER, 285, 0, Math.PI * 2);
  context.fill();
  for (const entry of segments) {
    const sector = new Path2D(sectorPath(entry.start, entry.end));
    context.fillStyle = entry.color ?? "#e0e5ec";
    context.fill(sector, "evenodd");
    context.strokeStyle = "#f1f3f6";
    context.lineWidth = Math.min(2.6, (entry.end - entry.start) * 0.42);
    context.stroke(sector);
  }
  const measureText = (text, size) => {
    context.font = `700 ${size}px ${font}`;
    return context.measureText(text).width;
  };
  for (const entry of segments) {
    const place = placeLabel(entry, measureText);
    if (!place) continue;
    context.save();
    context.translate(Number(place.x), Number(place.y));
    context.rotate(place.rotation * Math.PI / 180);
    context.font = `700 ${place.size}px ${font}`;
    context.fillStyle = entry.color ? labelColor(entry.color) : "#526071";
    for (const [index, line] of place.lines.entries()) {
      context.fillText(line, 0, (index - (place.lines.length - 1) / 2) * place.lineHeight);
    }
    context.restore();
  }
  context.strokeStyle = "#99a3b3";
  for (let minute = 0; minute < MINUTES_PER_DAY; minute += 30) {
    const hourMark = minute % 60 === 0;
    context.lineWidth = hourMark ? 2 : 1;
    context.beginPath();
    context.moveTo(...pointAt(minute, hourMark ? 267 : 273));
    context.lineTo(...pointAt(minute, 280));
    context.stroke();
    if (hourMark) {
      const cardinal = minute % 360 === 0;
      context.fillStyle = cardinal ? "#1c2534" : "#4a5567";
      context.font = `${cardinal ? "700 20" : "600 17"}px ${font}`;
      context.fillText(String(minute / 60).padStart(2, "0"), ...pointAt(minute, 304));
    }
  }
}
