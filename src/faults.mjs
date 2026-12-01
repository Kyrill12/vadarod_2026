// Demo switches that make the simulated bank API answer HTTP 500:
// read — every call the agent makes, send — only the execution of a confirmed payment.
export const faults = {
    read: process.env.FINPILOT_FAULT === 'read',
    send: process.env.FINPILOT_FAULT === 'send',
};
