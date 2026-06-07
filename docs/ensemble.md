# Ensemble and weighting

Submodels each emit a probability for the same market. They are combined in logit space and weighted by their **rolling Brier score**, so a model that has been well-calibrated recently carries more weight and a model that has degraded is automatically down-weighted. PAV calibration is computed for monitoring but is intentionally not applied in production.
