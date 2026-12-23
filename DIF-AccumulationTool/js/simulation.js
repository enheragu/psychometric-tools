// The two models of the items and the simulation of total scores. The page draws the curves with it, and runs this same
// file as a worker to simulate: the page can be used in the meantime, and the simulation can be cancelled.
(function (scope) {
  if (scope.DIFSimulation) return;

  var isWorker = typeof document === 'undefined';
  var address = isWorker ? '' : document.currentScript.src;

  // ── Models ────────────────────────────────────────────────────────────────

  function sigmoid(x) {
    return 1 / (1 + Math.exp(-x));
  }

  // One curve per threshold: probability of being above it at each θ. With only one threshold it is the 2PL.
  function cumulativeProbabilities(thetas, a, thresholds) {
    return thresholds.map(function (b) {
      return thetas.map(function (theta) { return sigmoid(a * (theta - b)); });
    });
  }

  // One curve per category: above its threshold and not above the next one.
  function categoryProbabilities(thetas, a, thresholds) {
    var above = cumulativeProbabilities(thetas, a, thresholds);
    above.unshift(thetas.map(function () { return 1; }));
    above.push(thetas.map(function () { return 0; }));
    return above.slice(0, -1).map(function (curve, category) {
      return curve.map(function (p, i) { return p - above[category + 1][i]; });
    });
  }

  // ── Simulation ────────────────────────────────────────────────────────────

  // What a group answers with: group B has its own parameters only in the items with DIF.
  function parametersOf(items, group) {
    return items.map(function (item) {
      return group === 'B' && item.hasDIF ? { a: item.a_b, b: item.b_b } : { a: item.a_a, b: item.b_a };
    });
  }

  function randomNormal(random) {
    return Math.sqrt(-2 * Math.log(1 - random())) * Math.cos(2 * Math.PI * random());
  }

  // Total scores of n people with θ ~ N(0,1). A person is above a threshold with the probability of the cumulative curve,
  // which is the same as θ plus a logistic error divided by a being above b. So only one random number is needed per
  // answer, and the category is the number of thresholds below that value.
  function simulateScores(n, parameters, random) {
    var scores = new Array(n);
    for (var person = 0; person < n; person += 1) {
      var theta = randomNormal(random);
      var score = 0;
      for (var item = 0; item < parameters.length; item += 1) {
        var u = random();
        var value = theta - Math.log(u / (1 - u)) / parameters[item].a;
        var b = parameters[item].b;
        for (var k = 0; k < b.length && b[k] < value; k += 1) score += 1;
      }
      scores[person] = score;
    }
    return scores;
  }

  function mean(values) {
    return values.reduce(function (sum, value) { return sum + value; }, 0) / values.length;
  }

  function sumOfSquares(values, center) {
    return values.reduce(function (sum, value) { return sum + (value - center) * (value - center); }, 0);
  }

  // (mean B − mean A) / pooled standard deviation, with n − 1 in the denominators.
  function cohensD(scoresA, scoresB, meanA, meanB) {
    var squares = sumOfSquares(scoresA, meanA) + sumOfSquares(scoresB, meanB);
    var pooled = Math.sqrt(squares / (scoresA.length + scoresB.length - 2));
    return pooled > 0 ? (meanB - meanA) / pooled : 0;
  }

  // config: { items, nA, nB, simulations }. Returns the means and Cohen's d of each simulation (meansA, meansB, ds), their
  // averages (meanA, meanB, cohensD), and the scores of the last one. onProgress(fraction) is called after each simulation.
  function simulate(config, onProgress, random) {
    var draw = random || Math.random;
    var parametersA = parametersOf(config.items, 'A');
    var parametersB = parametersOf(config.items, 'B');
    var result = { meansA: [], meansB: [], ds: [] };
    for (var i = 0; i < config.simulations; i += 1) {
      result.scoresA = simulateScores(config.nA, parametersA, draw);
      result.scoresB = simulateScores(config.nB, parametersB, draw);
      var meanA = mean(result.scoresA);
      var meanB = mean(result.scoresB);
      result.meansA.push(meanA);
      result.meansB.push(meanB);
      result.ds.push(cohensD(result.scoresA, result.scoresB, meanA, meanB));
      if (onProgress) onProgress((i + 1) / config.simulations);
    }
    result.meanA = mean(result.meansA);
    result.meanB = mean(result.meansB);
    result.cohensD = mean(result.ds);
    return result;
  }

  // The same, in a worker. Returns { finished, cancel }: finished is a promise with the result, and after cancel() it
  // never ends.
  function run(config, onProgress) {
    var worker = new Worker(address);
    var finished = new Promise(function (resolve, reject) {
      worker.onmessage = function (event) {
        if (!event.data.result) {
          onProgress(event.data.progress);
          return;
        }
        worker.terminate();
        resolve(event.data.result);
      };
      worker.onerror = function (event) {
        worker.terminate();
        reject(new Error(event.message || 'The worker could not be loaded'));
      };
    });
    worker.postMessage(config);
    return { finished: finished, cancel: function () { worker.terminate(); } };
  }

  if (isWorker) {
    scope.onmessage = function (event) {
      var lastReport = 0;
      var result = simulate(event.data, function (fraction) {
        var now = Date.now();
        if (now - lastReport < 100) return;
        lastReport = now;
        scope.postMessage({ progress: fraction });
      });
      scope.postMessage({ result: result });
    };
  }

  scope.DIFSimulation = {
    cumulativeProbabilities: cumulativeProbabilities,
    categoryProbabilities: categoryProbabilities,
    simulate: simulate,
    run: run,
  };
})(self);
