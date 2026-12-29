const add = document.querySelector<HTMLButtonElement>('#add')!;
const remove = document.querySelector<HTMLButtonElement>('#remove')!;
const quantity = document.querySelector<HTMLElement>('#quantity')!;
const total = document.querySelector<HTMLOutputElement>('#total')!;

const rate = 24;
const available = 4;
let count = 1;

function update(next: number): void {
  count = Math.max(1, Math.min(next, available));
  remove.disabled = count === 1;
  add.disabled = count === available;
  quantity.textContent = String(count);
  total.value = `${count} ${count === 1 ? 'kayak' : 'kayaks'} · $${count * rate} total`;
}

add.addEventListener('click', () => update(count + 1));
remove.addEventListener('click', () => update(count - 1));
update(count);
