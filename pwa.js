/**
 * HoloFram PWA Registration & Mobile Install Helper (iOS + Android)
 */
(function initHoloFramPWA() {
  if ('serviceWorker' in navigator) {
    window.addEventListener('load', () => {
      navigator.serviceWorker.register('./sw.js').catch(() => {});
    });
  }

  let deferredPrompt = null;
  const isStandalone =
    window.matchMedia('(display-mode: standalone)').matches ||
    window.navigator.standalone === true;
  const isIOS = /iPad|iPhone|iPod/.test(navigator.userAgent) && !window.MSStream;

  function updateInstallButtons() {
    document.querySelectorAll('[data-pwa-install]').forEach((btn) => {
      if (isStandalone) {
        btn.classList.add('hidden');
      } else {
        btn.classList.remove('hidden');
      }
    });
  }

  function showInstallGuideModal() {
    let modal = document.getElementById('pwaInstallModal');
    if (!modal) {
      modal = document.createElement('div');
      modal.id = 'pwaInstallModal';
      modal.className =
        'fixed inset-0 z-[100] flex items-center justify-center p-4 bg-black/80 backdrop-blur-md';
      modal.innerHTML = `
        <div class="w-full max-w-sm rounded-3xl p-6 border border-white/15 bg-[#0a0f1e]/95 shadow-2xl text-slate-100">
          <div class="flex items-center gap-3 mb-4">
            <img src="icons/icon-192.png" alt="HoloFram" class="w-12 h-12 rounded-2xl border border-cyan-400/40 shadow-lg" />
            <div>
              <h3 class="text-base font-bold text-white">ติดตั้งแอป HoloFram ลงมือถือ</h3>
              <p class="text-[11px] text-slate-400">เปิดเต็มจอเหมือนแอปจริง เข้าตั้งค่ารูป/วิดีโอได้ทันที</p>
            </div>
          </div>
          <div class="space-y-2.5 text-xs text-slate-300 leading-relaxed bg-white/[0.04] border border-white/10 rounded-2xl p-4 mb-5">
            ${
              isIOS
                ? `
                  <p class="font-semibold text-cyan-300">สำหรับ iPhone / iPad (Safari):</p>
                  <p>1. แตะปุ่ม <strong>แชร์ (Share ⬆️)</strong> ที่แถบด้านล่างของ Safari</p>
                  <p>2. เลื่อนลงแล้วแตะ <strong>"เพิ่มไปยังหน้าจอโฮม" (Add to Home Screen)</strong></p>
                  <p>3. กด <strong>"เพิ่ม" (Add)</strong> มุมขวาบน — ไอคอน HoloFram จะขึ้นบนหน้าจอมือถือทันที</p>
                `
                : `
                  <p class="font-semibold text-cyan-300">สำหรับ Android / Chrome / Edge:</p>
                  <p>1. แตะปุ่มเมนู <strong>จุด 3 จุด (⋮)</strong> มุมขวาบนของเบราว์เซอร์</p>
                  <p>2. เลือก <strong>"ติดตั้งแอป" (Install app)</strong> หรือ <strong>"เพิ่มลงในหน้าจอหลัก" (Add to Home screen)</strong></p>
                  <p>3. กดยืนยันเพื่อวางไอคอน HoloFram บนหน้าจอมือถือ</p>
                `
            }
          </div>
          <button type="button" id="closePwaModalBtn"
                  class="w-full py-2.5 rounded-2xl text-xs font-semibold bg-cyan-400 hover:bg-cyan-300 text-slate-950 transition cursor-pointer">
            เข้าใจแล้ว
          </button>
        </div>
      `;
      document.body.appendChild(modal);
      modal.addEventListener('click', (e) => {
        if (e.target === modal || e.target.id === 'closePwaModalBtn') {
          modal.remove();
        }
      });
    }
  }

  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();
    deferredPrompt = e;
    updateInstallButtons();
  });

  window.addEventListener('appinstalled', () => {
    deferredPrompt = null;
    document.querySelectorAll('[data-pwa-install]').forEach((btn) => btn.classList.add('hidden'));
  });

  document.addEventListener('DOMContentLoaded', () => {
    updateInstallButtons();
    document.querySelectorAll('[data-pwa-install]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        if (deferredPrompt) {
          deferredPrompt.prompt();
          try {
            await deferredPrompt.userChoice;
          } catch {}
          deferredPrompt = null;
        } else {
          showInstallGuideModal();
        }
      });
    });
  });
})();
