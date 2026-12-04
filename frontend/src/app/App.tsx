import { lazy, Suspense } from 'react'
import { BrowserRouter, Route, Routes } from 'react-router-dom'
import { ClientStateProvider } from '../state/ClientState'
import { AuthProvider } from '../auth/AuthProvider'
import { ApiProvider } from '../data/ApiProvider'
import { apiIsLive } from '../api'
import { RequireRole } from '../auth/RequireRole'
import { Layout, NotFound } from '../components/layout/Layout'
import Home from '../pages/Home'
import FindTutors from '../pages/FindTutors'
import TutorProfile from '../pages/TutorProfile'
import BecomeTutor from '../pages/BecomeTutor'
import RequirementBuilder from '../pages/RequirementBuilder'
import Compare from '../pages/Compare'
import Localities from '../pages/Localities'
import Saved from '../pages/Saved'
import { Login, Register, ResetPassword, VerifyEmail } from '../pages/auth/Auth'
import ParentDashboard from '../pages/dashboard/ParentDashboard'
import TutorDashboard from '../pages/dashboard/TutorDashboard'
import AdminDashboard from '../pages/dashboard/AdminDashboard'

const DemoStoreProvider = lazy(() => import('../demo/DemoStoreProvider'))

export default function App() {
  const routes = (
    <BrowserRouter>
      <AuthProvider>
        <ApiProvider>
          <Routes>
            <Route element={<Layout />}>
              <Route index element={<Home />} />
              <Route path="tutors" element={<FindTutors />} />
              <Route path="tutors/:id" element={<TutorProfile />} />
              <Route path="become-a-tutor" element={<BecomeTutor />} />
              <Route path="match" element={<RequirementBuilder />} />
              <Route path="compare" element={<Compare />} />
              <Route path="localities" element={<Localities />} />
              <Route path="saved" element={<Saved />} />
              <Route path="login" element={<Login />} />
              <Route path="register" element={<Register />} />
              <Route path="verify-email" element={<VerifyEmail />} />
              <Route path="reset-password" element={<ResetPassword />} />
              <Route path="dashboard/parent" element={<RequireRole roles={['parent']}><ParentDashboard /></RequireRole>} />
              <Route path="dashboard/tutor" element={<RequireRole roles={['tutor']}><TutorDashboard /></RequireRole>} />
              <Route path="admin" element={<RequireRole roles={['admin']}><AdminDashboard /></RequireRole>} />
              <Route path="*" element={<NotFound />} />
            </Route>
          </Routes>
        </ApiProvider>
      </AuthProvider>
    </BrowserRouter>
  )

  return (
    <ClientStateProvider>
      {apiIsLive ? routes : (
        <Suspense fallback={<div className="container-page py-16" role="status">Loading demo…</div>}>
          <DemoStoreProvider>{routes}</DemoStoreProvider>
        </Suspense>
      )}
    </ClientStateProvider>
  )
}
