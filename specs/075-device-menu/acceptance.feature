Feature: Choose the microphone, camera and speaker from the call, mid-call, and keep the choice

  @AC-001
  Scenario: AC-001 the Devices panel lists what the browser reports
    Given Avi is in a room's call with two microphones, two cameras and two speakers attached
    When he opens Devices
    Then he sees Microphone, Camera and Speaker choosers with the devices in use selected

  @AC-001
  Scenario: AC-001 no speaker chooser where the browser cannot route audio
    Given a browser without setSinkId
    When Avi opens Devices
    Then he sees Microphone and Camera only

  @AC-002
  Scenario: AC-002 switch microphone mid-call
    Given Avi is talking on the built-in microphone
    When he picks the USB microphone
    Then he is still in the call, his microphone is on, and it now comes from the USB microphone

  @AC-003
  Scenario: AC-003 the choice is kept for next time
    Given Avi picked the USB microphone and the external camera in his last call
    When he joins another call
    Then those devices are selected and used, and a remembered device that is no longer attached falls back to the default

  @AC-004
  Scenario: AC-004 a device is unplugged
    Given Avi's call uses the USB microphone
    When he unplugs it
    Then the call switches to the default microphone and tells him so

  @AC-005
  Scenario: AC-005 the browser blocks the camera
    Given the browser blocks camera access
    When Avi picks another camera
    Then he stays in the call with the old device and is told how to allow the camera

  @AC-006
  Scenario: AC-006 unnamed devices before access is granted
    Given the browser has not granted access and reports devices without names
    When Avi opens Devices
    Then the choices read "Microphone 1", "Microphone 2", "Camera 1"

  @AC-007
  Scenario: AC-007 keyboard and Hebrew
    Given the interface is in Hebrew
    When Avi opens Devices with the keyboard and presses Escape
    Then the panel's labels are in Hebrew, it closes, and focus is back on the Devices button

  @AC-008
  Scenario: AC-008 no device names in reports
    Given switching the camera fails
    When the failure is reported
    Then the report names the kind of device and failure only
