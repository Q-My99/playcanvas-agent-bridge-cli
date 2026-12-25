var BlinkEyes = pc.createScript('blinkEyes');
BlinkEyes.attributes.add('rightEyeMorphName', {
    type: 'string',
    default: 'eyeBlinkRight',
})
BlinkEyes.attributes.add('leftEyeMorphName', {
    type: 'string',
    default: 'eyeBlinkLeft',
})
BlinkEyes.attributes.add('blinkDuration', {
    type: 'number',
    default: 0.1,
    title: 'Blink Speed'
});
BlinkEyes.attributes.add('blinkDelay', {
    type: 'number',
    default: 4,
});
BlinkEyes.attributes.add('blinkLoop', {
    type: 'number',
    default: 4,
});

BlinkEyes.prototype.initialize = function () {
    this.shouldTalk = false;
    this.on('enable', () => this.enableBlink());
    this.on('disable', () => this.disableBlink());
    this.on('destroy', () => this.destroyBlink());
    this.enableBlink();
};

BlinkEyes.prototype.enableBlink = function () {
    if (this._blinkEnabled || this._blinkDestroyed) return;
    this._blinkEnabled = true;
    this._startTalking = () => { this.shouldTalk = true; };
    this._stopTalking = () => { this.shouldTalk = false; };
    this.app.on('startTakling', this._startTalking);
    this.app.on('stopTakling', this._stopTalking);
    this.postUpdate();
};

BlinkEyes.prototype.disableBlink = function () {
    if (!this._blinkEnabled) return;
    this._blinkEnabled = false;
    this.app.off('startTakling', this._startTalking);
    this.app.off('stopTakling', this._stopTalking);
    this.shouldTalk = false;
    this.releaseBlink();
};

BlinkEyes.prototype.destroyBlink = function () {
    this._blinkDestroyed = true;
    this.disableBlink();
};

BlinkEyes.prototype.releaseBlink = function () {
    const run = this._blinkRun;
    if (!run) return;
    this._blinkRun = null;
    const { tween, morph, eyes, update } = run;
    tween.off?.('update', update);
    this.entity.off?.('destroy', tween.stop, tween);
    tween.stop();
    // An animation or another driver may have taken ownership since our last write.
    for (const eye of eyes) {
        if (eye.last == null) continue;
        const current = morph.getWeight?.(eye.name);
        if (current == null || Math.abs(current - eye.last) < 1e-6)
            morph.setWeight(eye.name, eye.previous);
    }
};

BlinkEyes.prototype.postUpdate = function (dt) {
    if (!this._blinkEnabled) return;
    const morph = this.entity.model?.model?.morphInstances?.[0];
    if (this._blinkRun && this._blinkRun.morph !== morph) this.releaseBlink();
    if (this._blinkRun || !morph || typeof morph.setWeight !== 'function' ||
        typeof this.entity.tween !== 'function' || typeof pc.SineInOut !== 'function') return;
    if (this._retryIn > 0) {
        this._retryIn -= dt || 0;
        if (this._retryIn > 0) return;
    }
    const right = this.rightEyeMorphName, left = this.leftEyeMorphName;
    const has = name => morph._weightMap?.has(name) ?? morph.morph?.targets?.some(t => t.name === name);
    if (!has(right) || !has(left)) return;

    const eyes = (right === left ? [right] : [right, left]).map(name => ({ name }));
    const state = { value: 1 };
    // Keep the Tween itself. PlayCanvas 2 returns an EventHandle from on().
    let tween;
    const update = () => {
        if (this._blinkRun?.tween !== tween || this.entity.model?.model?.morphInstances?.[0] !== morph) return;
        const weight = 1 - Math.abs(state.value);
        for (const eye of eyes) {
            const current = morph.getWeight?.(eye.name);
            if (eye.last == null || Math.abs(current - eye.last) > 1e-6)
                eye.previous = current ?? 0;
            morph.setWeight(eye.name, weight);
            eye.last = weight;
        }
    };
    try {
        // Some hosts install entity.tween before the application's Tween manager is ready.
        tween = this.entity.tween(state);
        if (typeof tween?.stop !== 'function') throw Error('Tween unavailable');
        this._blinkRun = { tween, morph, eyes, update };
        tween.to({ value: -1 }, this.blinkDuration, pc.SineInOut)
            .repeat(Infinity, this.blinkLoop)
            .delay(this.blinkDelay);
        tween.on('update', update);
        tween.start();
    } catch (error) {
        this.releaseBlink();
        if (this._retryIn == null) console.warn('[blinkEyes] 等待 Tween 初始化', error);
        this._retryIn = 1;
    }
};
