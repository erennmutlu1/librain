using System.Text.Json.Nodes;
using LIBRAIN.Agents;
using LIBRAIN.Reading;
using LIBRAIN.Storage;
using Microsoft.Extensions.Logging.Abstractions;

// Standalone offline example demonstrating how to reuse LIBRAIN's core auditable-RAG
// contracts in any .NET 10 project without API keys, Qdrant, or network access.

Console.WriteLine("=== LIBRAIN Reusable Contracts Demo (Offline, No API Keys) ===");
Console.WriteLine();

// 1. Deterministic chunking (2,000-char target, 4,000-char max, 300-char overlap)
var chunker = new RecursiveChunker(NullLogger<RecursiveChunker>.Instance);
var sampleText = """
    1 Introduction
    Retrieval-augmented generation (RAG) combines parametric memory with a dense
    non-parametric index to ground language model outputs in retrieved passages.

    2 Experimental Design
    Graph-network physics simulators generalize across initial conditions and boundary
    geometries when trained on rollout trajectories.
    """;
var chunks = chunker.Chunk(sampleText);
Console.WriteLine($"[1] RecursiveChunker produced {chunks.Count} chunk(s) (section='{chunks[0].Section}', chars={chunks[0].Length}).");

// 2. Structural citation-validation contract (drops fabricated chunk references by construction)
var retrieved = new List<SearchHit>
{
    new("2005.11401", 0, chunks[0].Content, 0.86f, "1 Introduction", 1),
    new("gns-physics", 3, "Learned graph simulators roll out particle dynamics.", 0.81f, "2 Method", 4),
};
var retrievedKeys = retrieved.Select(h => (h.PaperId, h.ChunkIndex)).ToHashSet();

var rawEvidence = JsonNode.Parse("""
    [
      { "paper_id": "2005.11401", "chunk_index": 0, "support_type": "direct" },
      { "paper_id": "gns-physics", "chunk_index": 3, "support_type": "analogous" },
      { "paper_id": "9999.99999", "chunk_index": 42, "support_type": "direct" }
    ]
    """)!.AsArray();

var evidenceCheck = DiscoveryContract.ValidateEvidence(rawEvidence, retrieved);
Console.WriteLine($"[2] Citation Contract: claimed={evidenceCheck.Claimed}, kept={evidenceCheck.Evidence.Count}, dropped(fabricated)={evidenceCheck.Dropped}.");
if (evidenceCheck.Dropped != 1 || evidenceCheck.Evidence.Count != 2)
    throw new InvalidOperationException("Citation contract did not drop the fabricated reference as expected.");

// 3. Stage-1 Extrapolation-basis guard (normalizes pure_speculation to null chunk)
var rawBasis = JsonNode.Parse("""
    [
      {
        "claim_sentence": "Learned graph simulators could transfer to bio-logging movement models.",
        "basis_type": "analogy",
        "grounded_in_chunk_id": "gns-physics:3",
        "rationale": "Transfers rollout dynamics from particles to tracked animals."
      },
      {
        "claim_sentence": "This may eventually enable real-time ecological forecasting.",
        "basis_type": "pure_speculation",
        "grounded_in_chunk_id": "2005.11401:0",
        "rationale": "Speculative downstream consequence."
      }
    ]
    """)!.AsArray();

var basisCheck = DiscoveryContract.ValidateBasisOrThrow(rawBasis, retrievedKeys, Guid.NewGuid());
Console.WriteLine($"[3] Extrapolation Basis Guard: valid={basisCheck.Basis.Count}, normalized={basisCheck.Normalized}, pureSpec={basisCheck.PureSpeculation}.");

// 4. Stage-2 Halo-resistant claim validation + fail-closed semantics
var retrievedKeyStrings = retrieved.Select(h => $"{h.PaperId}:{h.ChunkIndex}").ToHashSet();
var rawClaims = JsonNode.Parse("""
    [
      {
        "sentence": "Learned graph simulators could transfer to bio-logging movement models.",
        "factuality_status": "EXTRAPOLATED",
        "supporting_chunks": [],
        "factual_hallucination_probability": 0.22,
        "rationale": "Hedged hypothesis framing."
      },
      {
        "sentence": "GraphCast achieves 99.4% accuracy on whale migration.",
        "factuality_status": "RISKY",
        "supporting_chunks": ["9999.99999:42"],
        "factual_hallucination_probability": 0.88,
        "rationale": "Unsupported fabricated statistic stated as fact."
      }
    ]
    """)!.AsArray();

var (claimResult, claimStats) = ClaimValidationScoring.BuildResult(rawClaims, retrievedKeyStrings);
var failClosed = ClaimValidationScoring.BuildResult(new JsonArray(), retrievedKeyStrings).Result;
Console.WriteLine($"[4] ClaimValidator Max-Risk: aggregateRisk={claimResult.AggregateRisk:F2} (filteredBadChunkRefs={claimStats.FilteredChunkRefs}); failClosed={failClosed.ValidationFailed} (risk={failClosed.AggregateRisk:F2}).");

// 5. Deterministic novelty + four-axis quality aggregation
var novelty = NoveltyScoring.FromSimilarity(0.58f);
var eval = DiscoveryScoring.Aggregate(novelty, plausibilityScore: 0.68f, structuralCoherenceScore: 0.78f);
Console.WriteLine($"[5] DiscoveryScoring: novelty={eval.NoveltyScore:F3}, plausibility={eval.PlausibilityScore:F2}, coherence={eval.StructuralCoherenceScore:F2}, quality={eval.QualityScore:F3}.");

Console.WriteLine();
Console.WriteLine("All LIBRAIN contracts verified offline.");
