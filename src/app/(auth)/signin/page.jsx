"use client";

import Link from "@/components/Link";
import ImageWithBasePath from "@/core/img/imagewithbasebath";
import { all_routes } from "@/Router/all_routes";
import React, { useState } from "react";
import { useRouter } from "next/navigation";
import { useAuth } from "@/contexts/AuthContext";
import { userLogin } from "@/services/authService";
import useDashboardRedirection from "@/hooks/useDashboardRedirection";
import DashboardSelectionModal from "@/components/modals/DashboardSelectionModal";
import PhoneOrEmailInput, { emptyLoginValue, toLoginPayload } from "@/components/auth/PhoneOrEmailInput";

const SignInPage = () => {
  const route = all_routes;
  const router = useRouter();
  const { login } = useAuth();
  
  // Dashboard redirection hook
  const {
    showDashboardModal,
    availableDashboards,
    redirecting,
    handleLoginRedirection,
    handleDashboardSelection,
    closeDashboardModal,
  } = useDashboardRedirection();

  // Country code + phone number, or email address
  const [loginValue, setLoginValue] = useState(emptyLoginValue);
  const [password, setPassword] = useState("");
  const [remember, setRemember] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(null);
  const [showPassword, setShowPassword] = useState(false);

  const handleSubmit = async (e) => {
    e.preventDefault();
    setError(null);
    // `identifier` (not `login`) so it does not hide the AuthContext login() below.
    const { valid, error: inputError, login: identifier, countryCode, phoneNumber } = toLoginPayload(loginValue);
    if (!valid) {
      setError(inputError);
      return;
    }
    setLoading(true);

    try {
      // `login` + `countryCode` identify the account; `phoneNumber` is kept for APIs
      // that do not read them yet.
      const payload = {
        login: identifier,
        countryCode,
        phoneNumber,
        password: password,
      };
      
      const data = await userLogin(payload);
      
      // Use the AuthContext login method to update auth state
      login(data);
      
      // Handle dashboard redirection based on user roles
      await handleLoginRedirection(data);
      
    } catch (err) {
      setError(err?.message || "Login failed. Please check your credentials.");
    } finally {
      setLoading(false);
    }
  };

  return (
    <>
      <div className="login-content user-login">
        <div className="login-logo">
          <ImageWithBasePath src="assets/logo/logo.png" alt="img" />
          <Link to={route.dashboard} className="login-logo logo-white">
            <ImageWithBasePath src="assets/logo/logo.png" alt />
          </Link>
        </div>
        <form onSubmit={handleSubmit}>
          <div className="login-userset">
            <div className="login-userheading">
              <h3>Sign In</h3>
              <h4>
                Access the Cassim platform with your account
              </h4>
            </div>
            {error && (
              <div className="alert alert-danger" role="alert">
                {error}
              </div>
            )}
            <PhoneOrEmailInput id="signin-login" value={loginValue} onChange={setLoginValue} disabled={loading || redirecting} showCountry={false} />
            <div className="form-login">
              <label>Password</label>
              <div className="pass-group">
                <input
                  type={showPassword ? "text" : "password"}
                  className="pass-input"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  required
                />
                <span 
                  className={`fas toggle-password ${showPassword ? "fa-eye" : "fa-eye-slash"}`}
                  onClick={() => setShowPassword(!showPassword)}
                  style={{ cursor: "pointer" }}
                />
              </div>
            </div>
            <div className="form-login authentication-check">
              <div className="row">
                <div className="col-6">
                  <div className="custom-control custom-checkbox">
                    <label className="checkboxs ps-4 mb-0 pb-0 line-height-1">
                      <input
                        type="checkbox"
                        checked={remember}
                        onChange={(e) => setRemember(e.target.checked)}
                      />
                      <span className="checkmarks" />
                      Remember me
                    </label>
                  </div>
                </div>
                <div className="col-6 text-end">
                  <Link
                    className="forgot-link"
                    to={route.forgotPassword}
                  >
                    Forgot Password?
                  </Link>
                </div>
              </div>
            </div>
            <div className="form-login">
              <button type="submit" className="btn btn-login" disabled={loading || redirecting}>
                {loading ? "Signing in..." : redirecting ? "Redirecting..." : "Sign In"}
              </button>
            </div>
            
          </div>
        </form>
      </div>

      {/* Dashboard Selection Modal */}
      <DashboardSelectionModal
        show={showDashboardModal}
        onHide={closeDashboardModal}
        dashboards={availableDashboards}
        onSelectDashboard={handleDashboardSelection}
        loading={redirecting}
      />
    </>
  );
};

export default SignInPage;
