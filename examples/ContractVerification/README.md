# Offline Reusable Contracts Example

A minimal, standalone .NET 10 console example showing how to reuse LIBRAIN's core auditable-RAG contracts in another project **without API keys, Qdrant, or network access**:

1. `RecursiveChunker` — deterministic text chunking with section resolution
2. `DiscoveryContract.ValidateEvidence` — zero-leak citation contract dropping fabricated references
3. `DiscoveryContract.ValidateBasisOrThrow` — Stage-1 `extrapolation_basis` validation and normalization
4. `ClaimValidationScoring.BuildResult` — halo-resistant max-risk aggregation and fail-closed empty-verdict handling
5. `NoveltyScoring.FromSimilarity` & `DiscoveryScoring.Aggregate` — deterministic novelty and four-axis quality scoring

## Run

```bash
dotnet run --project examples/ContractVerification
```
