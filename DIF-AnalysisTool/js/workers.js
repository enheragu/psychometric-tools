(function () {
  if (window.DIFWorkers) return;

  // The Python of js/mh.js and js/tsw.js, out of the page. Each one is a module with a function analyze(json), which
  // returns another JSON text.
  var python = window.PyodideRuntime.create({
    packages: ['numpy', 'scipy'],
    files: { 'mh.py': window.DIFMHRunner.PYTHON, 'tsw.py': window.DIFTSWRunner.PYTHON },
    pythonCode: 'import mh, tsw',
  });

  // As many as the memory of the device allows: each one takes about 200 MB.
  function maxWorkers() {
    var ram = navigator.deviceMemory || 0;
    return ram > 4 ? 3 : 2;
  }

  // onProgress(n) is called when the Python code says how far it has got.
  function run(method, payload, onProgress) {
    return python.call(method + '.analyze', JSON.stringify(payload), { onProgress: onProgress }).then(function (json) {
      // Python writes NaN and Infinity, which JSON does not have, for what cannot be computed.
      return JSON.parse(json.replace(/-?\b(NaN|Infinity)\b/g, 'null'));
    });
  }

  window.DIFWorkers = { maxWorkers: maxWorkers, load: python.ready, run: run, terminateAll: python.terminate };
})();
