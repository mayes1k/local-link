/* Local-Link — bootstrap. Order matters: settings first (theme, name), then UI and features. */
(function (LL) {
  'use strict';

  LL.version = '0.1.0';

  document.querySelectorAll('[data-app-version]').forEach((n) => { n.textContent = LL.version; });

  LL.ui.init();
  LL.settings.init();
  LL.transport.start();
  LL.transfers.init();
  LL.incoming.init();
  LL.devices.init();
})(window.LocalLink);
