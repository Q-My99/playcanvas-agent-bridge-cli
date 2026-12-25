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
    var self = this;

    this.shouldTalk = false;

    this._morphInstance = this.entity.model.model.morphInstances[0];
    if (!this._morphInstance) {
        console.error('No morph instance found.');
        return;
    }
    if(this._morphInstance._weightMap.has(this.rightEyeMorphName) === false){
        console.error('No right eye morph found..');
        return;
    }

    let blinkHandler = { value: 1 };
    let tweenHandler = this.entity.tween(blinkHandler)
        .to({ value: -1 }, this.blinkDuration, pc.SineInOut)
        .repeat(Infinity, this.blinkLoop)
        .delay(this.blinkDelay)
        .start();

    // PlayCanvas 2 returns an EventHandle from on(). Keep the Tween for stop().
    tweenHandler.on("update", () => {
        this._morphInstance.setWeight(this.rightEyeMorphName, 1 - Math.abs(blinkHandler.value));
        if (this.rightEyeMorphName !== this.leftEyeMorphName) {
            this._morphInstance.setWeight(this.leftEyeMorphName, 1 - Math.abs(blinkHandler.value));
        }
    });

    const startTalking = () => { self.shouldTalk = true; };
    const stopTalking = () => { self.shouldTalk = false; };
    this.app.on("startTakling", startTalking);
    this.app.on("stopTakling", stopTalking);

    this.on("destroy", () => {
        this.app.off("startTakling", startTalking);
        this.app.off("stopTakling", stopTalking);
        tweenHandler.stop();
    });
};
