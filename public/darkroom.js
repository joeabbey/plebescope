const controls = [
  ['brightness', 'Brightness', -100, 100, 0],
  ['contrast', 'Contrast', 0, 250, 100],
  ['gamma', 'Gamma', 20, 350, 100],
  ['saturation', 'Saturation', 0, 250, 100],
  ['black', 'Black point', 0, 254, 0],
  ['white', 'White point', 1, 255, 255],
  ['red', 'Red', 0, 200, 100],
  ['green', 'Green', 0, 200, 100],
  ['blue', 'Blue', 0, 200, 100],
];

export const defaults = Object.fromEntries(controls.map(([key, , , , value]) => [key, value]));

// A shared transfer table keeps the WebGL and software paths in sync.
export function curve(v) {
  const table = new Uint8ClampedArray(256);
  for (let i = 0; i < table.length; i++) {
    const t = Math.min(1, Math.max(0, (i - v.black) / (v.white - v.black)));
    const adjusted = (t ** (100 / v.gamma) - 0.5) * v.contrast + 50 + v.brightness;
    table[i] = adjusted * 2.55;
  }
  return table;
}

function software(canvas) {
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  return (input, v, table) => {
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(input, 0, 0, canvas.width, canvas.height);
    const pixels = ctx.getImageData(0, 0, canvas.width, canvas.height);
    const data = pixels.data;
    const sat = v.saturation / 100;
    for (let i = 0; i < data.length; i += 4) {
      const r = table[data[i]] * v.red / 100;
      const g = table[data[i + 1]] * v.green / 100;
      const b = table[data[i + 2]] * v.blue / 100;
      const y = 0.2126 * r + 0.7152 * g + 0.0722 * b;
      data[i] = y + (r - y) * sat;
      data[i + 1] = y + (g - y) * sat;
      data[i + 2] = y + (b - y) * sat;
    }
    ctx.putImageData(pixels, 0, 0);
  };
}

function gpu(gl) {
  const program = gl.createProgram();
  function compile(type, source) {
    const shader = gl.createShader(type);
    gl.shaderSource(shader, '#version 300 es\n' + source);
    gl.compileShader(shader);
    gl.attachShader(program, shader);
    gl.deleteShader(shader);
  }
  compile(gl.VERTEX_SHADER, `
    out vec2 uv;
    void main(){
      vec2 p = vec2(gl_VertexID == 1 ? 2.0 : 0.0, gl_VertexID == 2 ? 2.0 : 0.0);
      uv = vec2(p.x, 1.0 - p.y);
      gl_Position = vec4(2.0*p - 1.0, 0.0, 1.0);
    }`);
  compile(gl.FRAGMENT_SHADER, `
    precision highp float;
    uniform sampler2D frame, lut;
    uniform vec4 balance;
    in vec2 uv;
    out vec4 result;
    float tone(float x) { return texture(lut, vec2((x*255.0+0.5)/256.0,0.5)).r; }
    void main(){
      vec4 p = texture(frame,uv);
      vec3 c = vec3(tone(p.r),tone(p.g),tone(p.b)) * balance.rgb;
      float y = dot(c,vec3(0.2126,0.7152,0.0722));
      result = vec4(mix(vec3(y),c,balance.a),p.a);
    }`);
  gl.linkProgram(program);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) return null;
  gl.useProgram(program);
  const balance = gl.getUniformLocation(program, 'balance');
  const tex = gl.TEXTURE_2D;
  for (const [i, name] of ['frame', 'lut'].entries()) {
    gl.activeTexture(gl.TEXTURE0 + i);
    gl.bindTexture(tex, gl.createTexture());
    gl.texParameteri(tex, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
    gl.texParameteri(tex, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    gl.uniform1i(gl.getUniformLocation(program, name), i);
  }
  return (input, v, table, refresh) => {
    gl.viewport(0, 0, gl.drawingBufferWidth, gl.drawingBufferHeight);
    if (refresh) {
      gl.activeTexture(gl.TEXTURE0);
      gl.texImage2D(tex, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, input);
    }
    gl.activeTexture(gl.TEXTURE1);
    gl.texImage2D(tex, 0, gl.R8, 256, 1, 0, gl.RED, gl.UNSIGNED_BYTE, table);
    gl.uniform4f(balance, v.red / 100, v.green / 100, v.blue / 100, v.saturation / 100);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  };
}

function histogram(input, chart, sample) {
  const ctx = sample.getContext('2d', { willReadFrequently: true });
  ctx.clearRect(0, 0, sample.width, sample.height);
  ctx.drawImage(input, 0, 0, sample.width, sample.height);
  const pixels = ctx.getImageData(0, 0, sample.width, sample.height).data;
  const bins = new Uint32Array(256);
  for (let i = 0; i < pixels.length; i += 4) {
    if (pixels[i + 3]) bins[Math.round((pixels[i] + pixels[i+1] + pixels[i+2]) / 3)]++;
  }
  const plot = chart.getContext('2d');
  plot.clearRect(0, 0, chart.width, chart.height);
  const scale = (chart.height - 5) / Math.log1p(Math.max(1, ...bins));
  plot.fillStyle = '#88dcbc';
  bins.forEach((n, i) => plot.fillRect(i * 2, chart.height, 2, -Math.log1p(n) * scale));
}

export function createDarkroom(ui, viewer, changed) {
  const input = viewer.drawer.canvas;
  let canvas = document.createElement('canvas');
  const gl = canvas.getContext('webgl2', { premultipliedAlpha: false, antialias: false });
  let draw = gl && gpu(gl);
  const accelerated = Boolean(draw);
  if (!draw) {
    canvas = document.createElement('canvas');
    draw = software(canvas);
  }
  ui.engine.textContent = accelerated ? 'WebGL 2' : 'Software';
  canvas.className = 'tone-layer';
  canvas.hidden = true;
  input.after(canvas, ui['survey-window']);
  const sample = document.createElement('canvas');
  sample.width = 320;
  sample.height = 200;
  const values = { ...defaults };
  const sliders = new Map();
  let dirty = true;
  let animation, timer;
  function active() {
    return ui.adjust.checked && controls.some(([key]) => values[key] !== defaults[key]);
  }
  function paint() {
    animation = null;
    canvas.hidden = !active();
    if (canvas.hidden || !input.width) return;
    if (dirty) {
      const scale = accelerated ? 1 : Math.min(1, 1600 / Math.max(input.width, input.height));
      const w = Math.round(input.width * scale), h = Math.round(input.height * scale);
      if (canvas.width !== w || canvas.height !== h) {
        canvas.width = w;
        canvas.height = h;
      }
    }
    draw(input, values, curve(values), dirty);
    dirty = false;
  }
  function update() {
    animation ??= requestAnimationFrame(paint);
    if (!ui.develop.hidden && !timer) {
      timer = setTimeout(() => {
        timer = null;
        if (!ui.develop.hidden && input.width) histogram(input, ui.histogram, sample);
      }, 150);
    }
  }
  viewer.addHandler('update-viewport', () => {
    dirty = true;
    if (active() || !ui.develop.hidden) update();
  });
  canvas.addEventListener('webglcontextrestored', () => {
    draw = gpu(gl);
    dirty = true;
    update();
  });
  function sync() {
    for (const [key, { slider, output }] of sliders) {
      slider.value = values[key];
      output.value = key === 'gamma' ? (values[key] / 100).toFixed(2) :
        values[key] + (['black', 'white'].includes(key) ? '' : '%');
    }
    ui.darkroom.classList.toggle('modified', active());
    update();
    changed();
  }
  for (const [key, text, min, max, value] of controls) {
    const label = document.createElement('label');
    const slider = document.createElement('input');
    const output = document.createElement('output');
    Object.assign(slider, { type: 'range', min, max, value });
    slider.setAttribute('aria-label', text);
    slider.oninput = () => {
      values[key] = Number(slider.value);
      if (key === 'black') values.white = Math.max(values.white, values.black + 1);
      if (key === 'white') values.black = Math.min(values.black, values.white - 1);
      ui.adjust.checked = true;
      sync();
    };
    sliders.set(key, { slider, output });
    label.append(text, output, slider);
    ui['tone-controls'].append(label);
  }
  let split = 50, survey = '';
  function splitActive() {
    return survey ? ui['band-split'].checked : ui.split.checked;
  }
  function setSurvey(name) {
    survey = name;
    ui.viewer.classList.toggle('comparing', Boolean(survey));
    ui['wipe-left'].textContent = survey ? ui.band.dataset.telescope : 'Original';
    ui['wipe-right'].textContent = survey || 'Adjusted';
    divider(split);
    changed();
  }
  function divider(percent) {
    split = Math.max(0, Math.min(100, percent));
    ui.wipe.hidden = !splitActive() || ui.viewer.classList.contains('peeking');
    ui['survey-window'].style.clipPath = survey && splitActive() ? 'inset(0 0 0 ' + split + '%)' : '';
    ui.divider.style.left = split + '%';
    ui.divider.setAttribute('aria-valuenow', Math.round(split));
    canvas.style.clipPath = ui.split.checked ? 'inset(0 0 0 ' + split + '%)' : '';
    clipStars();
  }
  function clipStars() {
    const frame = ui.viewer.getBoundingClientRect();
    const edge = frame.left + frame.width * split / 100;
    for (const el of ui.viewer.querySelectorAll('.spike-preview')) {
      if (!ui.split.checked) { el.style.clipPath = ''; continue; }
      // OSD rotates the patch. Project the right half of the screen back
      // into patch coordinates to keep the divider vertical.
      const rect = el.getBoundingClientRect();
      const center = new OpenSeadragon.Point(rect.left + rect.width / 2, rect.top + rect.height / 2);
      const corners = [[edge, frame.top], [frame.right, frame.top], [frame.right, frame.bottom], [edge, frame.bottom]];
      const points = corners.map(([x, y]) => {
        const p = new OpenSeadragon.Point(x, y).minus(center).rotate(-viewer.viewport.getRotation(true));
        return (p.x + el.offsetWidth / 2) + 'px ' + (p.y + el.offsetHeight / 2) + 'px';
      });
      el.style.clipPath = 'polygon(' + points.join(',') + ')';
    }
  }
  ui.divider.onpointerdown = e => ui.divider.setPointerCapture(e.pointerId);
  ui.divider.onpointermove = e => {
    if (!ui.divider.hasPointerCapture(e.pointerId)) return;
    const rect = ui.wipe.getBoundingClientRect();
    divider((e.clientX - rect.left) / rect.width * 100);
  };
  ui.divider.onkeydown = e => {
    if (!['ArrowLeft', 'ArrowRight'].includes(e.key)) return;
    e.preventDefault();
    divider(split + (e.key === 'ArrowLeft' ? -2 : 2));
  };
  ui['band-split'].onchange = ui.split.onchange = () => divider(split);
  ui.adjust.onchange = sync;
  function reset() {
    Object.assign(values, defaults);
    ui.adjust.checked = true;
    ui.split.checked = false;
    divider(50);
    sync();
  }
  ui['reset-tone'].onclick = reset;
  return { reset, update, active, clipStars, setSurvey, splitActive };
}
