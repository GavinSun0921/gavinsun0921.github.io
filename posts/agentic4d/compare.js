(() => {
    const isZh = /^zh/i.test(document.documentElement.lang || '');
    const t = isZh ? {
        cloudPrefix: '单帧点云 · ',
        splitVal: (a, b) => '预测 ' + a + '%，实拍 ' + b + '%',
        timeTitle: (name, time) => name + ' · 时间 ' + time,
        loadErr: '加载失败，请重新选择场景。',
        cloudCap: title => title + '　拖动滑块旋转。单帧中被挡住的表面没有观测，换个角度就能看到空隙。',
        splitCap: (title, cam, note) => title + ' · 机位 ' + cam + '　' + note,
        replay: '重新播放',
        play: '播放流程',
        pause: '暂停播放',
        toDev: '评测端交给 Astra',
        fromDev: 'Astra 交给评测端',
        routeSep: '，',
        relCap: '相对降幅用减少量除以各场景首版的 AbsRel。横轴从 0 到 50%。',
        absCap: '首版 AbsRel 减去最终 AbsRel。横轴从 0 到 0.06，条形越长，误差减少得越多。',
        pxUnit: ' 像素',
    } : {
        cloudPrefix: 'Point cloud · ',
        splitVal: (a, b) => 'Render ' + a + '%, Real ' + b + '%',
        timeTitle: (name, time) => name + ' · t = ' + time,
        loadErr: 'Failed to load. Please select another scene.',
        cloudCap: title => title + ' — Drag to orbit. Surfaces occluded in this frame have no observations and appear as gaps.',
        splitCap: (title, cam, note) => title + ' · cam ' + cam + ' — ' + note,
        replay: 'Replay',
        play: 'Play flow',
        pause: 'Pause',
        toDev: 'Evaluator to Astra',
        fromDev: 'Astra to Evaluator',
        routeSep: ': ',
        relCap: 'Relative drop divides the reduction by each scene’s initial AbsRel (axis: 0%–50%).',
        absCap: 'Initial AbsRel minus final AbsRel (axis: 0–0.06; longer bars mean larger error reduction).',
        pxUnit: ' px',
    };

    const viewer = document.querySelector('#a4d-viewer');
    const base = viewer.dataset.base || '';
    const stage = viewer.querySelector('.a4d-stage');
    const slider = viewer.querySelector('input');
    const scenes = viewer.querySelectorAll('.a4d-scenes a');
    const caption = viewer.querySelector('figcaption p');
    const divider = viewer.querySelector('.a4d-split');
    const cloud = viewer.querySelector('.a4d-cloud');
    const orbit = cloud.querySelector('input');
    const modes = viewer.querySelector('.a4d-modes');
    const [compareButton, cloudButton] = modes.querySelectorAll('button');
    let requested, current, drawPoints;
    let showCloud = false;

    // Each file starts with 7 little-endian float32s, then one uint16 Z per
    // even row and column of the 360 x 480 training view, in scanline order.
    function pointRenderer(frame, buffer, time) {
        const [fx, fy, cx, cy, unit, pivot, frameId] = new Float32Array(buffer, 0, 7);
        const depth = new Uint16Array(buffer, 28);
        if (time !== frameId || depth.length !== 180 * 240) throw new Error('Depth frame mismatch');
        const texture = document.createElement('canvas');
        texture.width = 360;
        texture.height = 480;
        const source = texture.getContext('2d');
        source.drawImage(frame, 0, 0);
        const rgb = new Uint32Array(source.getImageData(0, 0, 360, 480).data.buffer);
        const count = depth.length;
        const xyz = new Float32Array(count * 3);
        const colors = new Uint32Array(count);
        for (let i = 0; i < count; ++i) {
            const x = (i % 180) * 2, y = Math.floor(i / 180) * 2;
            const z = depth[i] * unit;
            xyz[3*i] = (x - cx) * z / fx;
            xyz[3*i+1] = (y - cy) * z / fy;
            xyz[3*i+2] = z - pivot;
            colors[i] = rgb[y * 360 + x];
        }

        const canvas = cloud.querySelector('canvas');
        const {width, height} = canvas;
        const ctx = canvas.getContext('2d');
        const image = ctx.createImageData(width, height);
        const pixels = new Uint32Array(image.data.buffer);
        const zBuffer = new Float32Array(pixels.length);
        return () => {
            // Orbit around the median depth. Keep only the nearest point at each pixel.
            const angle = orbit.value * Math.PI / 180;
            const c = Math.cos(angle), s = Math.sin(angle);
            pixels.fill(0);
            zBuffer.fill(Infinity);
            for (let i = 0; i < count; ++i) {
                const x = xyz[3*i], y = xyz[3*i+1], z = xyz[3*i+2];
                const distance = pivot + c*z - s*x;
                if (distance <= 0) continue;
                const scale = 1.28 / distance;
                const u = Math.round(width / 2 + fx * (c*x + s*z) * scale);
                const v = Math.round(height / 2 + fy * y * scale);
                if (u < 1 || u >= width - 1 || v < 1 || v >= height - 1) continue;
                for (let row = v-1; row <= v+1; row++) {
                    const at = row * width + u;
                    for (let p = at-1; p <= at+1; p++) {
                        if (distance >= zBuffer[p]) continue;
                        pixels[p] = colors[i];
                        zBuffer[p] = distance;
                    }
                }
            }
            ctx.putImageData(image, 0, 0);
            cloud.querySelector('span').textContent = t.cloudPrefix + orbit.value + '°';
        };
    }

    function moveDivider() {
        stage.style.setProperty('--split', slider.value + '%');
        slider.setAttribute('aria-valuetext', t.splitVal(slider.value, 100 - slider.value));
    }

    async function show(scene) {
        const request = {scene};
        requested = request;
        const frame = new Image();
        frame.src = scene.href;
        const {frame: time, camera, note} = scene.dataset;
        const title = t.timeTitle(scene.textContent, time);
        try {
            await frame.decode();
            if (requested !== request) return;
            if (showCloud) {
                const file = await fetch(base + 'data/' + scene.textContent + '.bin');
                if (!file.ok) throw new Error('Missing point cloud');
                const data = await file.arrayBuffer();
                if (requested !== request) return;
                drawPoints = pointRenderer(frame, data, Number(time));
                drawPoints();
            }
        } catch {
            if (requested === request) {
                caption.textContent = t.loadErr;
                showCloud = !cloud.hidden;
            }
            return;
        }
        current = scene;
        for (const link of scenes) link.removeAttribute('aria-current');
        scene.setAttribute('aria-current', 'true');
        stage.style.setProperty('--frame', 'url("' + frame.src + '")');
        slider.value = 50;
        moveDivider();
        stage.hidden = false;
        modes.hidden = false;
        divider.hidden = showCloud;
        cloud.hidden = !showCloud;
        compareButton.setAttribute('aria-pressed', !showCloud);
        cloudButton.setAttribute('aria-pressed', showCloud);
        caption.textContent = showCloud
            ? t.cloudCap(title)
            : t.splitCap(title, camera, note);
    }

    orbit.addEventListener('input', () => drawPoints());
    compareButton.addEventListener('click', () => { showCloud = false; show(current); });
    cloudButton.addEventListener('click', () => { showCloud = true; show(current); });
    slider.addEventListener('input', moveDivider);
    for (const link of scenes) {
        link.addEventListener('click', event => {
            if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
            event.preventDefault();
            show(link);
        });
    }
    // Links from the analysis also restore comparison mode if the reader was viewing points.
    for (const jump of document.querySelectorAll('[data-a4d-scene]')) {
        const scene = Array.from(scenes).find(item => item.textContent === jump.dataset.a4dScene);
        if (!scene) continue;
        jump.addEventListener('click', () => {
            showCloud = false;
            show(scene);
        });
    }
    show(scenes[0]);

    /* Walk through the actual handoffs. Changing a step always pauses playback. */
    (() => {
        const flow = document.querySelector('#a4d-flow');
        const play = flow.querySelector('.a4d-play');
        const steps = [...flow.querySelectorAll('li button')];
        const note = flow.querySelector('figcaption p');
        let step = 0;
        let timer;

        function select(index) {
            step = index;
            steps.forEach((button, i) => button.setAttribute('aria-pressed', i === step));
            note.textContent = steps[step].parentElement.dataset.detail;
        }
        function pause() {
            clearTimeout(timer);
            timer = null;
            play.setAttribute('aria-pressed', 'false');
            play.textContent = step === steps.length - 1 ? t.replay : t.play;
        }
        function advance() {
            select(step);
            if (step === steps.length - 1) return pause();
            play.setAttribute('aria-pressed', 'true');
            play.textContent = t.pause;
            timer = setTimeout(() => { step++; advance(); }, 4500);
        }
        steps.forEach((button, i) => {
            const route = button.classList.contains('to-dev') ? t.toDev : t.fromDev;
            button.setAttribute('aria-label', route + t.routeSep + button.textContent);
            button.addEventListener('click', () => { select(i); pause(); });
        });
        play.hidden = false;
        play.addEventListener('click', () => {
            if (timer) return pause();
            if (step === steps.length - 1) step = 0;
            advance();
        });
        document.addEventListener('visibilitychange', () => { if (document.hidden) pause(); });
        select(0);
    })();

    /* This experiment's CSV has unquoted numeric fields and simple scene IDs. */
    (async () => {
        const figure = document.querySelector('#a4d-depth-chart');
        const buttons = figure.querySelectorAll('button');
        const bars = figure.querySelector('.a4d-bars');
        const caption = figure.querySelector('figcaption p');
        const response = await fetch(base + 'data/depth-stages.csv');
        if (!response.ok) return;
        const [header, ...rows] = (await response.text()).trim().split(/\r?\n/);
        const fields = header.split(',');
        const values = rows.map(line => {
            const cells = line.split(',');
            const start = Number(cells[fields.indexOf('initial_ar')]);
            const end = Number(cells[fields.indexOf('final_ar')]);
            return {scene: cells[0], change: start - end, percent: (start - end) / start * 100};
        }).filter(row => row.scene !== 'macro');

        function display(relative) {
            const key = relative ? 'percent' : 'change';
            const max = relative ? 50 : 0.06;
            buttons.forEach((button, i) => button.setAttribute('aria-pressed', i === Number(relative)));
            bars.replaceChildren();
            for (const record of [...values].sort((a, b) => b[key] - a[key])) {
                const row = document.createElement('div');
                const label = document.createElement('span');
                label.textContent = record.scene;
                const track = document.createElement('div');
                const bar = document.createElement('div');
                bar.style.width = record[key] / max * 100 + '%';
                track.append(bar);
                const value = document.createElement('b');
                value.textContent = relative ? record.percent.toFixed(1) + '%' : record.change.toFixed(5);
                row.append(label, track, value);
                bars.append(row);
            }
            caption.textContent = relative ? t.relCap : t.absCap;
        }
        buttons.forEach((button, i) => button.addEventListener('click', () => display(i === 1)));
        display(false);
        figure.hidden = false;
    })().catch(() => { /* Offline readers still have the result table and CSV links. */ });

    /* Inverse pinhole rotation. The fourth panel is the real target image.
       At fixed output y, projecting every x back to the source is an affine map. */
    (async () => {
        const figure = document.querySelector('#a4d-tilt');
        const canvas = figure.querySelector('canvas');
        const ctx = canvas.getContext('2d');
        const slider = figure.querySelector('input');
        const photo = new Image();
        photo.src = base + 'images/paper-windmill.webp';
        await photo.decode();
        const f = 364.26;
        const cx = photo.naturalWidth / 8 * 7;
        const cy = photo.naturalHeight / 2;
        const zoom = 3;
        const halfWidth = canvas.width / 2;
        const halfHeight = canvas.height / 2;

        function draw() {
            const degrees = Number(slider.value);
            const theta = degrees * Math.PI / 180;
            const c = Math.cos(theta);
            const s = Math.sin(theta);
            ctx.drawImage(photo, cx - halfWidth / zoom, cy - halfHeight / zoom,
                halfWidth / zoom, canvas.height / zoom, 0, 0, halfWidth, canvas.height);
            for (let row = 0; row < canvas.height; row++) {
                const y = (row + 0.5 - halfHeight) / (zoom * f);
                const divisor = c + s * y;
                const sourceY = cy + f * (c * y - s) / divisor;
                ctx.drawImage(photo, cx, sourceY - 0.5, halfWidth / (zoom * divisor), 1,
                    halfWidth, row, halfWidth, 1);
            }
            figure.querySelector('output').textContent = degrees.toFixed(2) + '°';
            figure.querySelector('strong').textContent = (f * Math.abs(Math.tan(theta))).toFixed(2) + t.pxUnit;
        }
        slider.addEventListener('input', draw);
        figure.querySelector('button').addEventListener('click', () => { slider.value = 0; draw(); });
        draw();
        figure.hidden = false;
    })().catch(() => { /* Keep the text and diagnostic table when images are unavailable. */ });
})();
