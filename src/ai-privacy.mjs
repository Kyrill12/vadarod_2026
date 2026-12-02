export function privateDemoEnabled() {
    return process.env.FINPILOT_PRIVATE_DEMO === '1';
}

export function cloudAiAllowed() {
    return !privateDemoEnabled() && process.env.FINPILOT_ALLOW_CLOUD_AI === '1';
}
