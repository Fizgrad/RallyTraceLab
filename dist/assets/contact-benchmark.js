// Mean Euclidean errors on individual hold-out impacts, rounded for display.
// Reproduce and check with tests/validate-contacts.cjs on gossardt/tt_rackets
// revision 159c6f040dd7832570b537b3b5fd00a97fc28c15 (authors' test split).
(() => {
  const records={
    // Specimen: [count, velocity vector error (m/s), spin vector error (r/s)].
    '01':[199,0.358,4.829], '02':[156,0.364,4.279], '03':[154,0.408,4.751],
    '04':[165,0.341,4.121], '05':[151,0.277,3.709], '06':[148,0.261,3.769],
    '07':[168,0.289,4.142], '08':[171,0.316,5.437], '09':[153,0.346,4.958],
    '10':[158,0.320,4.414]
  };
  if(typeof module!=='undefined' && module.exports) module.exports=records;
  if(typeof window!=='undefined') window.RubberContactBenchmark=records;
})();
