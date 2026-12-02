package modelprice

import (
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"strings"

	"github.com/seakee/cpa-manager-plus/apps/manager-server/internal/app"
	"github.com/seakee/cpa-manager-plus/apps/manager-server/internal/http/middleware"
	"github.com/seakee/cpa-manager-plus/apps/manager-server/internal/http/response"
	modelpricesvc "github.com/seakee/cpa-manager-plus/apps/manager-server/internal/service/modelprice"
	"github.com/seakee/cpa-manager-plus/apps/manager-server/internal/service/cpa"
	"github.com/seakee/cpa-manager-plus/apps/manager-server/internal/service/freshconfig"
)

type Handler struct {
	App *app.Context
}

func (h *Handler) Handle(w http.ResponseWriter, r *http.Request) {
	if !middleware.AuthorizePanel(w, r, h.App.AdminAuthService) {
		return
	}

	path := strings.TrimRight(r.URL.Path, "/")
	switch {
	case path == "/v0/management/model-prices/runtime-models" && r.Method == http.MethodGet:
		status, err := h.App.ModelPriceService.RuntimeModelPricingStatus(r.Context())
		if err != nil {
			if writeExternalGateError(w, err) {
				return
			}
			response.Error(w, http.StatusInternalServerError, err)
			return
		}
		response.JSON(w, http.StatusOK, status)
	case path == "/v0/management/model-prices/usage-summary" && r.Method == http.MethodGet:
		summary, err := h.App.ModelPriceService.UsageSummary(r.Context(), h.App.Config.QueryLimit)
		if err != nil {
			response.Error(w, http.StatusInternalServerError, err)
			return
		}
		response.JSON(w, http.StatusOK, summary)
	case path == "/v0/management/model-prices" && r.Method == http.MethodGet:
		prices, err := h.App.ModelPriceService.List(r.Context())
		if err != nil {
			response.Error(w, http.StatusInternalServerError, err)
			return
		}
		response.JSON(w, http.StatusOK, map[string]any{"prices": prices})
	case path == "/v0/management/model-prices" && r.Method == http.MethodPut:
		var req modelpricesvc.UpdateRequest
		if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
			response.Error(w, http.StatusBadRequest, err)
			return
		}
		prices, err := h.App.ModelPriceService.Replace(r.Context(), req.Prices)
		if err != nil {
			response.Error(w, modelPriceMutationStatus(err, http.StatusBadRequest), err)
			return
		}
		response.JSON(w, http.StatusOK, map[string]any{"prices": prices})
	case path == "/v0/management/model-prices/sync" && r.Method == http.MethodPost:
		var req modelpricesvc.SyncRequest
		if err := json.NewDecoder(r.Body).Decode(&req); err != nil && !errors.Is(err, io.EOF) {
			response.Error(w, http.StatusBadRequest, err)
			return
		}
		result, err := h.App.ModelPriceService.Sync(r.Context(), req)
		if err != nil {
			if writeExternalGateError(w, err) {
				return
			}
			response.Error(w, modelPriceMutationStatus(err, response.ModelPriceErrorStatus(err)), err)
			return
		}
		response.JSON(w, http.StatusOK, result)
	default:
		response.MethodNotAllowed(w)
	}
}

func modelPriceMutationStatus(err error, fallback int) int {
	if errors.Is(err, modelpricesvc.ErrStructureChangeAfterRawDeletion) {
		return http.StatusConflict
	}
	return fallback
}

func writeExternalGateError(w http.ResponseWriter, err error) bool {
	if errors.Is(err, cpa.ErrManagementRejected) {
		response.JSON(w, http.StatusConflict, map[string]string{"code": freshconfig.ReasonManagementRejected})
		return true
	}
	if errors.Is(err, cpa.ErrExternalTargetMoved) {
		response.JSON(w, http.StatusConflict, map[string]string{"code": freshconfig.ReasonTargetMoved})
		return true
	}
	if errors.Is(err, cpa.ErrExternalRejectionUnavailable) {
		response.JSON(w, http.StatusServiceUnavailable, map[string]string{"code": "external_cpa_authority_unavailable"})
		return true
	}
	return false
}
