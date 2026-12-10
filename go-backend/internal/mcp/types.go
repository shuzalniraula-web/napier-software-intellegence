package mcp

type AnalyzeRequest struct {
	Files []string `json:"files"`
}

type AnalyzeResponse struct {
	Status     string `json:"status"`
	FileCount  int32  `json:"file_count"`
	Findings   int32  `json:"findings"`
	Fixes      int32  `json:"fixes"`
}

type HealRequest struct {
	Files     []string `json:"files"`
	Repository string  `json:"repository"`
}

type HealResponse struct {
	Status   string `json:"status"`
	Fixes    int32  `json:"fixes"`
	Summary  string `json:"summary"`
}
