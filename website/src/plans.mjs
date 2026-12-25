import { OPEN, PRICE } from './facts.mjs';

const saved = PRICE.month * 12 - PRICE.year;
const list = (items) => `<ul class="ticks">${items.map((t) => `<li>${t}</li>`).join('')}</ul>`;
export const plans = () => `
<div class="period" role="group" aria-label="Billing period" style="margin-bottom:24px"><button type="button" data-period="month" aria-pressed="false">Monthly</button><button type="button" data-period="year" aria-pressed="true">Yearly, save $${saved}</button></div>
<div class="plans">
  <div class="plan rise"><h3>Student</h3><div class="cost">Free</div><p>For coursework, research and learning.</p>${list(['Every feature', 'As many models as you like', 'Checked with your school or university email'])}<a class="btn ghost" href="${OPEN.accounts ? '/account' : '/free-for-students'}">Get student access</a></div>
  <div class="plan main rise" style="--i:1"><h3>Professional</h3>
    <div class="cost" data-for="year">$${PRICE.year}<small>a year</small></div><div class="cost" data-for="month" hidden>$${PRICE.month}<small>a month</small></div>
    <p>For paid work and business use.</p>${list(['Every feature', 'Use the models in paid projects', 'New versions as they come out', 'Write to us and get an answer', 'Cancel whenever you want'])}
    ${OPEN.sales ? `<a class="btn" data-for="year" href="/account?plan=year">Choose yearly</a><a class="btn" data-for="month" href="/account?plan=month" hidden>Choose monthly</a>` : '<a class="btn" href="/download">Use the free beta</a>'}</div>
  <div class="plan rise" style="--i:2"><h3>Team or special request</h3><div class="cost" style="font-size:2rem">Let's talk</div><p>For several seats, or something Skyforge does not do yet.</p>${list(['Several people on one bill', 'Features built for your work'])}<a class="btn ghost" href="/contact">Write to us</a></div>
</div>
${OPEN.sales ? '' : '<p class="fine" style="margin-top:20px">Paid plans are not on sale yet. Until they are, the beta is free for everyone.</p>'}`;
